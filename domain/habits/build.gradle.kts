plugins { id("personalagent.jvm") }

dependencies {
    api(project(":core:model"))
    testImplementation(project(":core:testing"))
    testImplementation(project(":benchmark"))
    testImplementation(libs.serialization.json)
}
