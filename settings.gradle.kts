pluginManagement {
    includeBuild("build-logic")
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "PersonalAgent"

include(":core:common")

include(":core:model")

include(":core:testing")

include(":data:observations")

include(":data:merchants")

include(":data:relationships")

include(":data:campaigns")

include(":domain:lifegraph")

include(":domain:merchantresolver")

include(":domain:habits")

include(":domain:privacy")

include(":domain:offers")

include(":domain:agent")

include(":benchmark")

include(":core:database")

include(":core:datastore")

include(":core:security")

include(":platform:notifications")

include(":platform:location")

include(":platform:integrity")

include(":platform:genai")

include(":platform:sms")

include(":feature:onboarding")

include(":feature:timeline")

include(":feature:relationshipdetail")

include(":feature:permissions")

include(":feature:privacycenter")

include(":feature:debuglab")

include(":app")

include(":domain:transactions")

include(":core:ui")

include(":feature:leads")

include(":feature:conversation")
