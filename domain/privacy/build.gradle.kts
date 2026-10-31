plugins { id("personalagent.jvm") }

dependencies {
    implementation(project(":core:model"))
    implementation(project(":core:common"))
}

dependencies { api(libs.coroutines.core) }

dependencies { testImplementation(project(":core:testing")) }
