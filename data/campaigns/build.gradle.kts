plugins { id("personalagent.android.library") }

dependencies {
    implementation(project(":core:database"))
    api(project(":domain:privacy"))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.coroutines.test)
}
