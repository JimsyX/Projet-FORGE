import type { CameraPreset, CharacterManifest, CharacterRenderer, QualityProfileName, RenderStats } from '@eco/characters-contract';
import { effectiveProfile, pickLod } from '@eco/characters-contract';
import { Box3, Color, DoubleSide, RenderPipeline, DirectionalLight, HemisphereLight, Mesh, MeshPhysicalMaterial, MeshSSSNodeMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, ShadowMaterial, Scene, SRGBColorSpace, Vector3, WebGPURenderer, GPUTimer, type Object3D } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mrt, normalView, pass, builtinAOContext, screenUV } from 'three/tsl';
import { ssao } from 'three/addons/tsl/display/SSAONode.js';
import { cameraFor } from './camera.ts';
import { classify } from './materials.ts';
import { renderSettings, type RenderSettings } from './profile.ts';
import { FrameMeter } from './stats.ts';

/** Forge ne sait pas si l'appareil a un GPU : WebGPU si le navigateur l'offre, sinon WebGL2 (même code). */
const hasWebGpu = (): boolean => typeof navigator !== 'undefined' && 'gpu' in navigator;

export async function createThreeRenderer(canvas: HTMLCanvasElement): Promise<CharacterRenderer> {
  const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL: !hasWebGpu() });
  await renderer.init();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  scene.background = new Color(0x20242b);
  scene.add(new HemisphereLight(0xffffff, 0x2a2f38, 1.1));
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(2, 4, 3);
  sun.castShadow = true;
  scene.add(sun);
  const floor = new Mesh(new PlaneGeometry(6, 6), new ShadowMaterial({ opacity: 0.35 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new PerspectiveCamera(35, 1, 0.05, 50);
  const meter = new FrameMeter();
  const timer = new GPUTimer(renderer);

  let manifest: CharacterManifest | undefined;
  let body: Object3D | undefined;
  let height = 1.7;
  let profileName: QualityProfileName = 'balanced';
  let preset: CameraPreset = 'orbit';
  let settings: RenderSettings = renderSettings('balanced', { lod: 1, wasm: false, hairStrands: false, ssao: false, sss: false });
  let running = true;
  const skinOriginals = new WeakMap<Mesh, Mesh['material']>();

  const place = () => {
    const pose = cameraFor(preset, height, camera.fov);
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
  };
  const resize = () => {
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 360;
    renderer.setPixelRatio(settings.pixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const kindOf = (mesh: Mesh) => classify(`${mesh.name} ${(mesh.material as { name?: string }).name ?? ''}`);

  let pipeline: RenderPipeline | undefined;
  const setSsao = (on: boolean) => {
    pipeline = undefined;
    if (!on) return;
    // Passe de profondeur/normales, puis la scène dont l'éclairage ambiant est atténué par l'occlusion.
    const prePass = pass(scene, camera);
    prePass.transparent = false;
    prePass.setMRT(mrt({ output: normalView }));
    const ao = ssao(prePass.getTextureNode('depth'), prePass.getTextureNode(), camera);
    const scenePass = pass(scene, camera);
    scenePass.contextNode = builtinAOContext(ao.getTextureNode().sample(screenUV).r);
    pipeline = new RenderPipeline(renderer);
    pipeline.outputNode = scenePass;
  };

  const apply = () => {
    if (!manifest) return;
    const { settings: chosen, name } = effectiveProfile(manifest, { hasGpu: hasWebGpu(), lowEnd: profileName === 'mobile-low' });
    settings = renderSettings(profileName === 'mobile-low' ? name : profileName, manifest.profiles[profileName] ?? chosen, globalThis.devicePixelRatio ?? 1);
    sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
    body?.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      const kind = kindOf(mesh);
      const material = mesh.material as MeshPhysicalMaterial;
      if (kind === 'cloth') {
        // Duvet de tissu : un reflet « sheen » bon marché, sans shader lourd.
        material.sheen = settings.skinSss ? 1 : 0.6;
        material.sheenRoughness = 0.5;
        material.sheenColor.set(0xffffff);
      } else if (kind === 'hair') {
        // Cartes de cheveux (les brins GPU viendront avec le module WASM/compute) : découpe alpha, deux faces.
        if (settings.hair === 'none') mesh.visible = false;
        else {
          mesh.visible = true;
          material.alphaTest = 0.4;
          material.side = DoubleSide;
        }
      }
      if (kind !== 'skin') return;
      const original = skinOriginals.get(mesh) ?? mesh.material;
      skinOriginals.set(mesh, original);
      if (!settings.skinSss) {
        mesh.material = original;
        return;
      }
      const base = original as MeshPhysicalMaterial;
      const sss = new MeshSSSNodeMaterial();
      sss.color.copy(base.color);
      sss.map = base.map;
      sss.normalMap = base.normalMap;
      sss.roughness = 0.55;
      sss.thicknessColorNode = null;
      mesh.material = sss;
    });
    setSsao(settings.ssao);
    resize();
  };

  const loop = () => {
    if (!running) return;
    const start = performance.now();
    timer.begin();
    if (pipeline) pipeline.render();
    else renderer.render(scene, camera);
    const cpu = performance.now() - start;
    void Promise.resolve(timer.end()).then((t) => meter.frame(performance.now(), cpu, t ? t.delta : null), () => meter.frame(performance.now(), cpu));
  };
  renderer.setAnimationLoop(loop);

  return {
    backend: 'three',
    async load(next, baseUrl) {
      manifest = next;
      const { settings: chosen } = effectiveProfile(next, { hasGpu: hasWebGpu(), lowEnd: false });
      const url = `${baseUrl.replace(/\/$/, '')}/${pickLod(next, chosen.lod)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Impossible de lire ${url}`);
      const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), url.slice(0, url.lastIndexOf('/') + 1));
      if (body) scene.remove(body);
      body = gltf.scene;
      const box = new Box3().setFromObject(body);
      height = Math.max(0.5, box.getSize(new Vector3()).y);
      scene.add(body);
      profileName = next.profile;
      apply();
      place();
    },
    setProfile(name) {
      profileName = name;
      apply();
    },
    setCamera(next) {
      preset = next;
      place();
    },
    stats(): RenderStats {
      return meter.stats();
    },
    dispose() {
      running = false;
      renderer.setAnimationLoop(null);
      renderer.dispose();
    },
  };
}
