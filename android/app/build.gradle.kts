plugins {
    id("com.android.application")
}

import java.io.File
import java.util.Properties

android {
    namespace = "com.kurofufu.pet"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.kurofufu.pet"
        minSdk = 26
        targetSdk = 35
        versionCode = 50106
        versionName = "1.3.1"
    }

    val signingHome = File(System.getProperty("user.home"))
    val signingDir = File(signingHome, ".kurofufu-android")
    val legacySigningDir = File(signingHome, ".kurocat-android")
    val signingPropsFile = File(signingDir, "signing.properties").takeIf { it.isFile }
        ?: File(legacySigningDir, "signing.properties")
    fun signingEnv(name: String) = System.getenv("KUROFUFU_ANDROID_$name")
        ?: System.getenv("KUROCAT_ANDROID_$name")
    val signingProps = Properties().apply {
        if (signingPropsFile.exists()) {
            signingPropsFile.inputStream().use { load(it) }
        }
    }
    val configuredKeystore = signingEnv("KEYSTORE") ?: signingProps.getProperty("storeFile")
    val keystoreFile = configuredKeystore?.let { File(it) }
        ?: File(signingDir, "kurofufu-release.jks").takeIf { it.isFile }
        ?: File(legacySigningDir, "kurocat-release.jks")
    val storePass = signingEnv("STORE_PASS") ?: signingProps.getProperty("storePassword")
    val keyAliasVal = signingEnv("KEY_ALIAS") ?: signingProps.getProperty("keyAlias")
    val keyPass = signingEnv("KEY_PASS") ?: signingProps.getProperty("keyPassword")

    signingConfigs {
        if (keystoreFile.exists() && !storePass.isNullOrBlank() && !keyAliasVal.isNullOrBlank() && !keyPass.isNullOrBlank()) {
            create("release") {
                storeFile = keystoreFile
                storePassword = storePass
                keyAlias = keyAliasVal
                keyPassword = keyPass
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfigs.findByName("release")?.let {
                signingConfig = it
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.14.0")
}
