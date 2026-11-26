// What the bundle expects of a browser and JavaScriptCore does not have. Evaluated before core.js, with `__random(n)`
// (n random bytes, from the system) given by the host: Yjs draws its client id from it.
var crypto = {
  getRandomValues: function (array) {
    var bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
    var random = __random(bytes.length)
    for (var i = 0; i < bytes.length; i += 1) bytes[i] = random[i]
    return array
  },
}
// Presence checks itself on a timer in a browser; here the host says it again when it should (collab.renew).
var setInterval = function () { return 0 }
var clearInterval = function () {}
var setTimeout = function () { return 0 }
var clearTimeout = function () {}
