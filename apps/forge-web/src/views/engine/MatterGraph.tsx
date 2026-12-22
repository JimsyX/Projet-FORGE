import '@xyflow/react/dist/style.css';
import {
  addNode,
  linkNodes,
  moveNode,
  nodeInfo,
  nodeNames,
  NODES,
  isRecipeName,
  possibleSources,
  RECIPE_LIMITS,
  recipeCost,
  removeNode,
  setNodeValue,
  usedNodes,
  type NodeInfo,
  type NodeInput,
  type NodeKindId,
  type Recipe,
  type RecipeNode,
} from '@eco/engine';
import { Background, Controls, Handle, Position, ReactFlow, useNodesState, type Connection, type Edge, type Node, type NodeProps, type NodeTypes, type ReactFlowInstance } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

type BoxData = { node: RecipeNode; info: NodeInfo; name: string; chosen: boolean; idle: boolean };
type Box = Node<BoxData, 'box'>;

const hex = (value: number) => `#${value.toString(16).padStart(6, '0')}`;
const FAMILIES: readonly { id: NonNullable<NodeInfo['family']>; label: string }[] = [
  { id: 'couleur', label: 'Couleurs' },
  { id: 'motif', label: 'Motifs' },
  { id: 'forme', label: 'Forme de l’objet' },
  { id: 'réglage', label: 'Barres de l’objet' },
  { id: 'calcul', label: 'Calculs' },
];
/** Au-delà, les plus anciennes étapes sont oubliées. */
const MAX_STEPS = 50;

/** Une boîte du graphe : ses entrées à gauche (reliées, ou leur valeur), sa sortie à droite. */
function BoxView({ data }: NodeProps<Box>) {
  const { node, info, name, chosen, idle } = data;
  return (
    <div className={`mg-box${chosen ? ' mg-chosen' : ''}${idle ? ' mg-idle' : ''}`} title={idle ? 'Cette boîte n’est reliée à rien : elle ne change pas la matière.' : info.hint} data-testid={`matter-box-${node.id}`}>
      <div className="mg-title">
        <span aria-hidden="true">{info.icon}</span> {name}
      </div>
      {info.gives && <Handle type="source" id="out" position={Position.Right} className={`mg-${info.gives}`} />}
      {info.inputs.map((input, k) => (
        <div key={input.label} className="mg-row">
          {input.linkable && <Handle type="target" id={`in-${k}`} position={Position.Left} className={`mg-${input.flow}`} />}
          <span>{input.label}</span>
          {node.links[k] === null && (input.flow === 'color' ? <i className="mg-swatch" style={{ background: hex(node.values[k]!) }} /> : <small>{node.values[k]} %</small>)}
        </div>
      ))}
    </div>
  );
}
const NODE_TYPES: NodeTypes = { box: BoxView };

/** Une valeur (barre ou couleur) : la scène la suit pendant le geste, elle est gardée une fois relâchée. */
function ValueInput({ input, value, onSlide, onDone, testId }: { input: NodeInput; value: number; onSlide: (value: number) => void; onDone: (value: number) => void; testId: string }) {
  const field = useRef<HTMLInputElement>(null);
  const read = (text: string) => (input.flow === 'color' ? Number.parseInt(text.slice(1), 16) : Number(text));
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const el = field.current;
    const end = () => el && done.current(read(el.value));
    el?.addEventListener('change', end);
    return () => el?.removeEventListener('change', end);
  }, []);
  return input.flow === 'color' ? (
    <input ref={field} type="color" value={hex(value)} onChange={(e) => onSlide(read(e.target.value))} aria-label={input.label} data-testid={testId} />
  ) : (
    <input ref={field} type="range" min={0} max={100} value={value} onChange={(e) => onSlide(read(e.target.value))} aria-label={input.label} data-testid={testId} />
  );
}

/**
 * Fabriquer une matière en reliant des boîtes (14k-3b, mode Expert ; chargé à la demande).
 *
 * En clair : chaque boîte fait une petite chose (« Nuage » : des taches douces) et la boîte « Matière »
 * est le résultat. La scène, juste au-dessus, suit chaque geste. Rien n'est du code : la recette est
 * vérifiée ici puis par le moteur, qui assemble lui-même le dessin.
 *
 * Tout se fait aussi sans glisser, au clavier comme au doigt : la boîte choisie montre ses entrées,
 * et chacune dit d'où vient sa valeur dans une liste.
 */
export default function MatterGraph({ recipe, onChange, onRemove, onClose }: { recipe: Recipe; onChange: (next: Recipe, keep: boolean) => boolean; onRemove: () => void; onClose: () => void }) {
  const output = recipe.nodes.find((x) => x.kind === 'output')!;
  const [chosenId, setChosenId] = useState(output.id);
  const [steps, setSteps] = useState<Recipe[]>([]);
  const [problem, setProblem] = useState<string>();
  const [name, setName] = useState(recipe.name);
  const [flow, setFlow] = useState<ReactFlowInstance<Box, Edge>>();
  const area = useRef<HTMLDivElement>(null);
  const lab = useRef<HTMLElement>(null);
  useEffect(() => {
    // (Entre accolades : des navigateurs renvoient ici une promesse, que React prendrait pour un ménage à faire.)
    lab.current?.scrollIntoView({ block: 'start' });
  }, []);
  const kept = useRef(recipe);
  const chosen = recipe.nodes.find((x) => x.id === chosenId) ?? output;
  const names = useMemo(() => nodeNames(recipe), [recipe]);
  useEffect(() => setName(recipe.name), [recipe.name]);

  /** Une étape terminée : gardée avec la scène, et annulable. */
  const commit = (next: Recipe) => {
    if (JSON.stringify(next) === JSON.stringify(kept.current) || !onChange(next, true)) return;
    const before = kept.current;
    kept.current = next;
    setSteps((s) => [...s, before].slice(-MAX_STEPS));
  };
  const attempt = (make: () => Recipe): boolean => {
    try {
      commit(make());
      setProblem(undefined);
      return true;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  const undo = () => {
    const before = steps.at(-1);
    if (!before || !onChange(before, true)) return;
    kept.current = before;
    setSteps(steps.slice(0, -1));
    setProblem(undefined);
  };

  const boxes = useMemo<Box[]>(() => {
    const used = usedNodes(recipe);
    return recipe.nodes.map((node) => ({
      id: String(node.id),
      type: 'box',
      position: { x: node.at[0], y: node.at[1] },
      data: { node, info: nodeInfo(node.kind), name: names.get(node.id)!, chosen: node.id === chosen.id, idle: !used.has(node.id) },
      ariaLabel: names.get(node.id)!,
    }));
  }, [recipe, names, chosen.id]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Box>(boxes);
  // Les mesures faites par le graphe restent : seuls la place et le contenu viennent de la recette.
  useEffect(() => setNodes((now) => boxes.map((b) => ({ ...now.find((n) => n.id === b.id), ...b }))), [boxes, setNodes]);
  const edges = useMemo<Edge[]>(
    () =>
      recipe.nodes.flatMap((node) =>
        node.links.flatMap((from, k) => {
          if (from === null) return [];
          const gives = nodeInfo(recipe.nodes.find((x) => x.id === from)!.kind).gives;
          return [{ id: `${node.id}-${k}`, source: String(from), sourceHandle: 'out', target: String(node.id), targetHandle: `in-${k}`, className: `mg-edge-${gives}`, ariaLabel: `${names.get(from)} vers ${names.get(node.id)}, ${nodeInfo(node.kind).inputs[k]!.label}` }];
        }),
      ),
    [recipe, names],
  );

  const connect = ({ source, target, targetHandle }: Connection) => {
    const input = Number(targetHandle?.slice(3));
    if (attempt(() => linkNodes(recipe, Number(source), Number(target), input))) setChosenId(Number(target));
  };

  /** Pose une boîte au milieu de ce qu'on voit, sans recouvrir exactement une autre. */
  const add = (kind: Exclude<NodeKindId, 'output'>) => {
    const box = area.current?.getBoundingClientRect();
    const middle = flow && box ? flow.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : { x: 0, y: 0 };
    let [x, y] = [Math.round(middle.x) - 80, Math.round(middle.y) - 40];
    while (recipe.nodes.some((n) => Math.abs(n.at[0] - x) < 24 && Math.abs(n.at[1] - y) < 24)) [x, y] = [x + 28, y + 28];
    attempt(() => {
      const added = addNode(recipe, kind, [x, y]);
      setChosenId(added.id);
      return added.recipe;
    });
  };
  const remove = () => attempt(() => removeNode(recipe, chosen.id));

  // Le clavier du graphe ne doit pas supprimer ni annuler un objet de la scène.
  const keys = (e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    const wanted = !typing && (e.key === 'Delete' || e.key === 'Backspace') ? remove : !typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' ? undo : undefined;
    if (!typing) e.stopPropagation();
    if (!wanted) return;
    e.preventDefault();
    wanted();
  };

  const rename = () => {
    const next = name.trim();
    if (next === recipe.name) return setName(next);
    if (!isRecipeName(next)) {
      setProblem(`Le nom doit faire de 1 à ${RECIPE_LIMITS.maxNameChars} caractères.`);
      return setName(recipe.name);
    }
    attempt(() => ({ ...recipe, name: next }));
  };

  const info = nodeInfo(chosen.kind);
  const sources = possibleSources(recipe, chosen.id);
  const cost = recipeCost(recipe);
  return (
    <section ref={lab} className="matter-lab" aria-label={`Matière « ${recipe.name} »`} onKeyDown={keys} data-testid="matter-graph" data-matter-nodes={recipe.nodes.length} data-matter-cost={cost}>
      <header className="mg-head">
        <label className="editor-field">
          <span>Nom de la matière</span>
          <input value={name} maxLength={RECIPE_LIMITS.maxNameChars} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === 'Enter' && rename()} data-testid="matter-name" />
        </label>
        <button className="btn btn-small" onClick={undo} disabled={steps.length === 0} data-testid="matter-undo">
          ↶ Annuler
        </button>
        <button className="btn btn-small" onClick={onRemove} data-testid="matter-remove">
          Supprimer la matière
        </button>
        <button className="btn btn-small btn-primary" onClick={onClose} data-testid="matter-close">
          Terminé
        </button>
      </header>
      <p className="muted">
        <small>
          Relie le point de droite d’une boîte au point de gauche d’une autre : en glissant, ou en touchant l’un puis l’autre. Tout finit dans la boîte 🔮 Matière. Motifs utilisés : {cost} sur {RECIPE_LIMITS.maxCost}.
        </small>
      </p>
      <div className="mg-add" role="group" aria-label="Ajouter une boîte">
        {FAMILIES.map((family) => (
          <div key={family.id} role="group" aria-label={family.label}>
            <small className="muted">{family.label}</small>
            {NODES.filter((k) => k.family === family.id).map((k) => (
              <button key={k.id} className="btn btn-small" title={k.hint} onClick={() => add(k.id as Exclude<NodeKindId, 'output'>)} disabled={recipe.nodes.length >= RECIPE_LIMITS.maxNodes} data-testid={`matter-add-${k.id}`}>
                <span aria-hidden="true">{k.icon}</span> {k.label}
              </button>
            ))}
          </div>
        ))}
      </div>
      {problem && (
        <p className="status-warn" role="alert" data-testid="matter-problem">
          ⚠ Impossible : {problem.replace(/\.$/, '')}.
        </p>
      )}
      <div className="mg-body">
        <div className="mg-canvas" ref={area} aria-label="Boîtes et liens">
          <ReactFlow<Box, Edge>
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) => setChosenId(Number(n.id))}
            onEdgeClick={(_, e) => setChosenId(Number(e.target))}
            onNodeDragStop={(_, n) => attempt(() => moveNode(recipe, Number(n.id), [n.position.x, n.position.y]))}
            onConnect={connect}
            onInit={setFlow}
            deleteKeyCode={null}
            connectOnClick
            connectionRadius={28}
            fitView
            minZoom={0.3}
            maxZoom={1.6}
            forceColorMode="dark"
            ariaLabelConfig={{
              'controls.ariaLabel': 'Commandes du graphe',
              'controls.zoomIn.ariaLabel': 'Agrandir',
              'controls.zoomOut.ariaLabel': 'Réduire',
              'controls.fitView.ariaLabel': 'Tout afficher',
              'handle.ariaLabel': 'Point de connexion',
              'node.a11yDescription.default': 'Entrée ou Espace pour choisir la boîte ; ses entrées se règlent à côté du graphe.',
              'edge.a11yDescription.default': 'Un lien entre deux boîtes.',
            }}
          >
            <Background gap={24} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className="mg-side" aria-label="Boîte choisie">
          <label className="editor-field">
            <span>Boîte choisie</span>
            <select value={chosen.id} onChange={(e) => setChosenId(Number(e.target.value))} data-testid="matter-chosen">
              {recipe.nodes.map((x) => (
                <option key={x.id} value={x.id}>
                  {nodeInfo(x.kind).icon} {names.get(x.id)}
                </option>
              ))}
            </select>
          </label>
          <small className="muted">{info.hint}</small>
          {info.inputs.map((input, k) => {
            const link = chosen.links[k]!;
            return (
              <div key={`${chosen.id}-${input.label}`} className="mg-input" role="group" aria-label={input.label}>
                <span>
                  {input.label}
                  {link === null && input.flow === 'number' && ` : ${chosen.values[k]} %`}
                </span>
                {input.linkable && (
                  <select value={link ?? ''} onChange={(e) => attempt(() => linkNodes(recipe, e.target.value ? Number(e.target.value) : null, chosen.id, k))} aria-label={`${input.label} : d’où vient sa valeur`} data-testid={`matter-link-${k}`}>
                    <option value="">Réglé ici</option>
                    {sources.map((x) => (
                      <option key={x.id} value={x.id}>
                        ← {names.get(x.id)}
                      </option>
                    ))}
                  </select>
                )}
                {link === null && <ValueInput input={input} value={chosen.values[k]!} onSlide={(value) => onChange(setNodeValue(recipe, chosen.id, k, value), false)} onDone={(value) => commit(setNodeValue(recipe, chosen.id, k, value))} testId={`matter-value-${k}`} />}
              </div>
            );
          })}
          {chosen.kind !== 'output' && (
            <button className="btn btn-small" onClick={remove} data-testid="matter-remove-box">
              Retirer cette boîte
            </button>
          )}
        </aside>
      </div>
    </section>
  );
}
