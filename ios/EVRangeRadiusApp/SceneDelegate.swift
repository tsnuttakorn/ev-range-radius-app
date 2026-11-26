internal import Expo
internal import ExpoLiveActivity
import UIKit

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  // Dismiss active Dynamic Island Live Activities when the user closes/discards the app scene
  // from the App Switcher (normal backgrounding only fires sceneDidEnterBackground, keeping
  // confirmed trip Live Activities alive while minimizing).
  override func sceneDidDisconnect(_ scene: UIScene) {
    ExpoLiveActivityModule.endAllActivitiesImmediately(wait: true)
    super.sceneDidDisconnect(scene)
  }
}
