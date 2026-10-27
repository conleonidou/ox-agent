plugins { `kotlin-dsl` }

kotlin { jvmToolchain(17) }

dependencies {
    implementation(libs.agp)
    implementation(libs.kotlin.gradle)
    implementation(libs.compose.gradle)
}
