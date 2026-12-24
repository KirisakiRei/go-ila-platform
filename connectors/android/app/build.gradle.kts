plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.rekavia.connector"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.rekavia.connector"
        minSdk = 26
        targetSdk = 34
        versionCode = 9
        versionName = "1.2.6"
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"https://app.ilatrading.com\"")
    }

    buildFeatures {
        buildConfig = true
    }

    val ksPath = System.getenv("ILA_KEYSTORE_PATH")
    val ksFile = if (!ksPath.isNullOrBlank()) file(ksPath) else file("../ila-release.keystore")
    if (ksFile.exists()) {
        signingConfigs {
            create("release") {
                storeFile = ksFile
                storePassword = System.getenv("ILA_KEYSTORE_PASSWORD") ?: "ilaplatform-release"
                keyAlias = System.getenv("ILA_KEY_ALIAS") ?: "ila"
                keyPassword = System.getenv("ILA_KEY_PASSWORD") ?: storePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfigs.findByName("release")?.let { signingConfig = it }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ".debug"
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf("META-INF/LICENSE*", "META-INF/NOTICE*")
        }
    }
}

dependencies {
    // Go Local Connector core hasil `gomobile bind` -> app/libs/rekavia-core.aar
    implementation(fileTree(mapOf("dir" to "libs", "include" to listOf("*.aar"))))

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
