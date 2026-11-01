plugins { id("personalagent.jvm") }

dependencies {
    api(project(":domain:lifegraph"))
    implementation(project(":domain:offers"))
    testImplementation(libs.coroutines.test)
    testImplementation(project(":core:testing"))
}
