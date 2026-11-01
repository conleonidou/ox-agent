plugins { id("personalagent.jvm") }

dependencies {
    implementation(project(":core:model"))
    implementation(project(":core:common"))
}

dependencies { api(project(":domain:lifegraph")) }

dependencies { implementation(libs.serialization.json) }

dependencies { testImplementation(project(":core:testing")) }
