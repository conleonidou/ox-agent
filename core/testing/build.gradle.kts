plugins {
    id("personalagent.jvm")
    jacoco
}

dependencies {
    api(libs.coroutines.test)
    api(project(":domain:lifegraph"))
    implementation(libs.junit)
}
