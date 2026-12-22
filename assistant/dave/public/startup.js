// Retry only the two read-only requests that gate startup on a sleeping host.
export async function readStartup(path, api, waiting, delay = ms => new Promise(done => setTimeout(done, ms))) {
  if (path !== '/preview/config' && path !== '/workspace') throw new Error('Unexpected startup path.');
  const delays = [1500, 3500, 7000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(path);
    } catch (error) {
      const temporary = [502, 503, 504].includes(error.status) || error.name === 'TypeError';
      if (!temporary || attempt >= delays.length) throw error;
      waiting();
      await delay(delays[attempt]);
    }
  }
}
