plugins { id("personalagent.compose.library") }

dependencies {
    implementation(project(":core:ui"))
    implementation(project(":domain:agent"))
}
