// swift-tools-version: 5.9
import PackageDescription

// 仅依赖签名校验固定的原生运行库。权重由用户选择下载，不随应用分发。
let package = Package(
    name: "LocalSpeech", platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "LocalSpeech", targets: ["LocalSpeech"]),
        .executable(name: "miraleaf-speech", targets: ["SpeechCLI"])
    ],
    targets: [
        .binaryTarget(name: "SherpaIOS",
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/xcframework/sherpa-onnx-v2.0.4-ios-static.xcframework.zip",
            checksum: "4a4e58ea56acfb240003cb2fcf15c88117b3afbc75e779ab7fa12c7a005c8979"),
        .binaryTarget(name: "SherpaMacOS",
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/xcframework/sherpa-onnx-v2.0.4-macos-static.xcframework.zip",
            checksum: "6bf091daa974d63f63230b5f444d6439108d068e27d0f394e7465ab349e194b6"),
        .binaryTarget(name: "RuntimeIOS",
            url: "https://github.com/csukuangfj/onnxruntime-libs/releases/download/v1.28.1/onnxruntime-ios-static-xcframework-1.28.1.xcframework.zip",
            checksum: "992d8a0cc6014cccc3a7815c36bbff5e5a06833ea2c4d47dd43ef071f639cf9d"),
        .binaryTarget(name: "RuntimeMacOS",
            url: "https://github.com/csukuangfj/onnxruntime-libs/releases/download/v1.28.1/onnxruntime-macos-static-xcframework-1.28.1.xcframework.zip",
            checksum: "38c9a1e8bcf2497ff5eb721195743e4b4367ade3cd1eb9869c0cfd1bd367c36b"),
        .target(name: "LocalSpeech", dependencies: [
            .target(name: "SherpaIOS", condition: .when(platforms: [.iOS])),
            .target(name: "RuntimeIOS", condition: .when(platforms: [.iOS])),
            .target(name: "SherpaMacOS", condition: .when(platforms: [.macOS])),
            .target(name: "RuntimeMacOS", condition: .when(platforms: [.macOS]))
        ], linkerSettings: [.linkedLibrary("c++")]),
        .executableTarget(name: "SpeechCLI", dependencies: ["LocalSpeech"])
    ]
)
