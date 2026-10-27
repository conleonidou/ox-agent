plugins {
    id("personalagent.jvm")
    jacoco
}

dependencies {
    api(project(":core:model"))
    api(libs.coroutines.core)
}
