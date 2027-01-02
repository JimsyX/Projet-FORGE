// Les trois applications Android de Prisme : Prisme, Shield et Hope (ADR-188).
pluginManagement {
    repositories {
        google()
        mavenCentral()
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "prisme"
include(":app")
