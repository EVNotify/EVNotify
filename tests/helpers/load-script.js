const fs = require('fs');
const path = require('path');
const vm = require('vm');

module.exports = function loadScript(relative, globals) {
    let source = fs.readFileSync(path.resolve(__dirname, '../..', relative), 'utf8');
    if (relative.endsWith('.vue')) source = source.split('<script>')[1].split('</script>')[0];
    source = source.replace(/^\s*import .*;$/gm, '').replace('export default', 'module.exports =');
    const context = Object.assign({ module: { exports: {} }, console: { log() {}, error() {} } }, globals);
    vm.runInNewContext(source, context, { filename: relative });
    return context.module.exports;
};
