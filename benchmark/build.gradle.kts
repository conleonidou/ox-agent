plugins { id("personalagent.jvm") }

dependencies {
    api(project(":domain:lifegraph"))
    implementation(libs.serialization.json)
    testImplementation(project(":core:testing"))
}

tasks.register<Test>("replayDemo") {
    description = "Replay the checked-in Coffee Lab scenario against the local in-memory store."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    filter { includeTestsMatching("*.FixtureReplayTest.coffeeLabDemo") }
    testLogging.showStandardStreams = true
}
