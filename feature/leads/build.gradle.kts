plugins { id("personalagent.compose.library") }

dependencies {
    implementation(project(":core:ui"))
    implementation(project(":domain:offers"))
    implementation(project(":domain:privacy"))
}
