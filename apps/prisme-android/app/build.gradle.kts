// Trois petites applications, un seul code : pas de code natif, aucune bibliothèque (JUnit ne sert qu'aux essais).
plugins {
    id("com.android.application")
}

fun prop(name: String, fallback: String): String = (findProperty(name) as String?)?.takeIf { it.isNotBlank() } ?: fallback

// Où Prisme et Shield lisent les versions. La CI en donne une autre, locale, pour ses essais seulement.
val source = prop("prisme.source", "https://github.com/JimsyX/Projet-FORGE/releases/download/android-latest/")

android {
    namespace = "app.prisme"
    compileSdk = 37
    defaultConfig {
        minSdk = 26
        targetSdk = 37
        versionCode = prop("prisme.versionCode", "1").toInt()
        versionName = "0.1.${prop("prisme.versionCode", "1")}"
        buildConfigField("String", "SOURCE", "\"$source\"")
        manifestPlaceholders["cleartext"] = source.startsWith("http://").toString()
    }
    buildFeatures {
        buildConfig = true
    }
    flavorDimensions += "app"
    productFlavors {
        create("prisme") { applicationId = "app.ecosysteme.prisme" }
        create("shield") { applicationId = "app.ecosysteme.shield" }
        create("hope") { applicationId = "app.ecosysteme.hope" }
    }
    sourceSets {
        // Les mises à jour ne vont que dans Prisme et Shield : Hope n'a ni ce code, ni Internet.
        getByName("prisme").java.directories.add("src/maj/java")
        getByName("shield").java.directories.add("src/maj/java")
        // La copie de secours, pour celles qui ont quelque chose à garder.
        getByName("shield").java.directories.add("src/copie/java")
        getByName("hope").java.directories.add("src/copie/java")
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
        // Une application privée, en français, sans ressources de texte à traduire.
        disable += listOf("HardcodedText", "SetTextI18n")
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
