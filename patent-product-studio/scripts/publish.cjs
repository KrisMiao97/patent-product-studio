const fs = require('node:fs/promises');
const {COPYFILE_EXCL} = require('node:fs').constants;

const linkUnavailable = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'ENOSYS']);

async function requireNewOutput(output) {
  try {
    await fs.lstat(output);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const error = Error('Output already exists: ' + output);
  error.code = 'EEXIST';
  throw error;
}

async function publishFile(temporary, output, overwrite = false) {
  if (overwrite) {
    await fs.rename(temporary, output);
    return;
  }
  try {
    await fs.link(temporary, output);
  } catch (error) {
    if (!linkUnavailable.has(error.code)) throw error;
    await requireNewOutput(output);
    await fs.copyFile(temporary, output, COPYFILE_EXCL);
  }
}

module.exports = {publishFile, requireNewOutput};
