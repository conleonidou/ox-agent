plugins { id("personalagent.jvm") }

dependencies {
    api(project(":domain:lifegraph"))
    implementation(project(":domain:offers"))
    api(project(":domain:privacy"))
    testImplementation(libs.coroutines.test)
}
