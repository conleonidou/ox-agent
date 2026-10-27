plugins { id("personalagent.compose.library") }

dependencies {
    api(project(":domain:lifegraph"))
    api(project(":domain:habits"))
}
