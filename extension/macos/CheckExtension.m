// Parse the embedded extension with the same WebKit API a Mac browser can use.
// Parsing the signed bundle also checks that its manifest is in the right place.
#import <WebKit/WebKit.h>

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) return 2;
        NSBundle *bundle = [NSBundle bundleWithPath:[NSString stringWithUTF8String:argv[1]]];
        NSString *version = [NSString stringWithUTF8String:argv[2]];
        if (!bundle) return 2;
        if (@available(macOS 15.4, *)) {
            [WKWebExtension extensionWithAppExtensionBundle:bundle completionHandler:^(WKWebExtension *extension, NSError *error) {
                if (error || extension.errors.count || extension.manifestVersion != 3 ||
                    ![extension.displayName isEqual:@"Miraleaf Clipper"] ||
                    ![extension.manifest[@"version"] isEqual:version] ||
                    !extension.hasBackgroundContent || !extension.hasCommands) {
                    NSLog(@"WebKit validation failed %@ %@ %@", error, extension.errors, extension.displayName);
                    exit(1);
                }
                NSLog(@"WebKit validated %@ %@ (MV3)", extension.displayName, version);
                exit(0);
            }];
            [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:30]];
            NSLog(@"Timed out waiting for WebKit");
            return 1;
        }
        return 0;
    }
}
