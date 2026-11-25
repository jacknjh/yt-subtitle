# JSON compatibility

`json2.js` is Douglas Crockford's public-domain JSON compatibility implementation, used only when ExtendScript has no native JSON object.

Source: https://github.com/douglascrockford/JSON-js/blob/master/json2.js

The file retains its original public-domain notice. No package installation or network access is needed at runtime.

# Offline capitalization detection

`compromise.js` is the unmodified browser build of [Compromise](https://github.com/spencermountain/compromise), version 14.20.0, distributed under the MIT license in `compromise.LICENSE`.

Source package: https://registry.npmjs.org/compromise/-/compromise-14.20.0.tgz (`package/builds/compromise.js`).

It supplies English entity tags for the optional sentence-start capitalization setting. Detection is best effort; protected words preserve unfamiliar names and brands. The bundle runs locally without an API key, package installation or network access.
