// Compare retained JS heap after warmup on the same page, without a reload between samples.
const fs = require('node:fs');
module.exports = async function measure(page, label, started, exercise) {
  const startup = Math.round(performance.now() - started);
  const cdp = await page.context().newCDPSession(page);
  const samples = [];
  try {
    for (let batch = 0; batch < 5; batch++) {
      await exercise();
      await cdp.send('HeapProfiler.collectGarbage');
      const { usedSize } = await cdp.send('Runtime.getHeapUsage');
      samples.push(Math.round(usedSize / 10485.76) / 100);
    }
  } finally {
    await cdp.detach();
  }
  const line = label + ' ready in ' + startup + ' ms. Retained JS heap in MiB ' + samples.join(', ');
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + line + '\n');
  if (startup > 5000 || samples.at(-1) - samples[0] > 16) {
    throw Error('Renderer exceeded the 5 s startup or 16 MiB retained growth budget.');
  }
};
