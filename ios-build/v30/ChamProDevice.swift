// Native torch adapter for the existing v30 torch button. No image processing.
import AVFoundation
import Capacitor

@objc(ChamProBridgeViewController)
class ChamProBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ChamProDevicePlugin())
    }
}

@objc(ChamProDevicePlugin)
public class ChamProDevicePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ChamProDevicePlugin"
    public let jsName = "ChamProDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "toggleTorch", returnType: CAPPluginReturnPromise)
    ]

    @objc func toggleTorch(_ call: CAPPluginCall) {
        guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
            call.reject("Hãy cho phép và mở camera trước khi bật đèn.")
            return
        }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              device.hasTorch, device.isTorchAvailable else {
            call.reject("Camera hiện tại không hỗ trợ đèn.")
            return
        }
        do {
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }
            if device.torchMode == .on {
                device.torchMode = .off
            } else {
                try device.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel)
            }
            call.resolve(["enabled": device.torchMode == .on])
        } catch {
            call.reject("Không điều khiển được đèn camera.", nil, error)
        }
    }
}
