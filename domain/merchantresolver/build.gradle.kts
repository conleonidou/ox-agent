plugins { id("personalagent.jvm") }

dependencies {
    api(project(":domain:lifegraph"))
    implementation(libs.serialization.json)
    testImplementation(project(":core:testing"))
    testImplementation(project(":domain:transactions"))
    testImplementation(project(":benchmark"))
}
