plugins { id("personalagent.jvm") }

dependencies {
    api(project(":core:model"))
    testImplementation(project(":benchmark"))
    testImplementation(libs.serialization.json)
    testImplementation(libs.coroutines.test)
}

dependencies { api(project(":domain:lifegraph")) }
