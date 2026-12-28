import javax.inject.Inject

// Une application Android minuscule, sans code natif ni bibliothèque : une page web (Boreal et le
// moteur en WebAssembly) servie depuis l'APK, sans réseau.
//
// Deux usages, choisis par des propriétés Gradle (-Plecteur.…) :
// - Boreal pour Android : -Plecteur.id=app.ecosysteme.boreal -Plecteur.nom=BoréalFX …
// - le lecteur modèle (sans propriétés) : identifiant, nom et version « provisoires », que Forge
//   remplace en publiant un jeu (forge-apk, publish.rs), avant de le signer.
plugins {
    id("com.android.application")
}

// Les valeurs provisoires du lecteur modèle : Forge les cherche et les remplace (même longueur pour
// l'identifiant ; le nom et la version peuvent être plus courts).
val modelId = "app.forge.jeu.p0000000000000000"
val modelName = "FORGE_NOM_DU_JEU" + "_".repeat(84)
val modelVersion = "0000000000.0000000000.0000000000"

fun prop(name: String, fallback: String): String = (findProperty(name) as String?)?.takeIf { it.isNotBlank() } ?: fallback

val web = prop("lecteur.web", rootProject.file("../../brands/boreal/apps/boreal-home/dist").path)

// La page web est rangée dans assets/web/ (servie à https://appassets.androidplatform.net/). La
// tâche est déclarée à Android par l'API des variantes (fin du fichier), qui la lance avant
// l'assemblage des fichiers de l'APK.
abstract class CopyWeb : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val source: DirectoryProperty

    // Les lecteurs Flash, LÖVE et Scratch (9 Mo) ne servent qu'à Boreal : le lecteur modèle va dans chaque jeu publié.
    @get:Input
    abstract val players: Property<Boolean>

    @get:OutputDirectory
    abstract val output: DirectoryProperty

    @get:Inject
    abstract val files: FileSystemOperations

    @TaskAction
    fun copy() {
        val from = source.get().asFile
        check(File(from, "index.html").isFile) {
            "Page web introuvable : $from (construire Boreal d'abord : pnpm --filter @eco/boreal build)"
        }
        files.sync {
            from(from)
            if (!players.get()) exclude("lecteurs/**")
            into(output.get().dir("web"))
        }
    }
}

val copyWeb = tasks.register<CopyWeb>("copyWeb") {
    source.set(file(web))
    players.set(prop("lecteur.id", modelId) != modelId)
    output.set(layout.buildDirectory.dir("lecteur-assets"))
}

android {
    namespace = "app.forge.lecteur"
    compileSdk = 37
    defaultConfig {
        applicationId = prop("lecteur.id", modelId)
        minSdk = 24
        targetSdk = 37
        versionCode = prop("lecteur.versionCode", "1").toInt()
        versionName = prop("lecteur.versionName", modelVersion)
        resValue("string", "app_name", prop("lecteur.nom", modelName))
    }
    buildFeatures {
        resValues = true
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    lint {
        // Le lecteur charge seulement ses propres fichiers (voir MainActivity) : JavaScript et le pont
        // ForgeAndroid sont voulus.
        disable += listOf("SetJavaScriptEnabled", "JavascriptInterface")
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyWeb, CopyWeb::output)
    }
}

// L'outil officiel de Google pour les fichiers Google Play (14l-3) : le greffon Android l'a déjà en lui,
// rien de plus n'est téléchargé. La CI lui donne le fichier fait par Forge (.github/workflows/android.yml) :
// ./gradlew -q :app:bundletool --args="validate --bundle=/chemin/jeu.aab"
tasks.register<JavaExec>("bundletool") {
    classpath = files(listOf(project, rootProject).map { it.buildscript.configurations.getByName("classpath") })
    mainClass = "com.android.tools.build.bundletool.BundleToolMain"
}
