plugins {
    `kotlin-dsl`
}

gradlePlugin {
    plugins {
        create("pluginsForCoolKids") {
            id = "rust"
            implementationClass = "RustPlugin"
        }
    }
}

repositories {
    google()
    mavenCentral()
}

dependencies {
    compileOnly(gradleApi())
    implementation("com.android.tools.build:gradle:9.5.2")
    // La même version que dans ../build.gradle.kts : sinon, celle qu'apporte l'outil d'Android passe devant.
    runtimeOnly("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
}

