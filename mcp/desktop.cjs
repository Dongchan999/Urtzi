'use strict';
const path = require('node:path');
const fs = require('node:fs');
const local = require('node:module').createRequire(process.execPath);
if (process.argv[2] === '--selection-grade') {
  // Only file names enter this helper. The excerpt never leaves the GUI process.
  const rules = local('./cli/rules.js');
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const file = fs.realpathSync(request.file);
  const root = request.root && fs.realpathSync(request.root);
  const relative = root && path.relative(root, file);
  if (!root || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    process.stdout.write('blocked');
  } else {
    const policy = request.memory ? rules.read(path.join(request.memory, 'rules.json')) : null;
    process.stdout.write(rules.higher(rules.gradeOf(policy, request.file), rules.gradeOf(policy, file)));
  }
} else if (process.argv[2] === '--attach-grade') {
  // The person attached this file to a chat with a button, so the document-folder
  // limit does not apply; the person's grade rules still do. Only paths come in.
  const rules = local('./cli/rules.js');
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const file = fs.realpathSync(request.file);
  const policy = request.memory ? rules.read(path.join(request.memory, 'rules.json')) : null;
  process.stdout.write(rules.higher(rules.gradeOf(policy, request.file), rules.gradeOf(policy, file)));
} else {
  local('./mcp/urtzi-mcp.js').start();
}
