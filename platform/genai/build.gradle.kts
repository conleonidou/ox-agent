plugins { id("personalagent.android.library") }

dependencies {
    api(project(":domain:privacy"))
    implementation(libs.coroutines.core)
    debugImplementation(libs.serialization.json)
    testImplementation(libs.coroutines.test)
}
