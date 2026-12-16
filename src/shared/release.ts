/** Where released apps find the server and new versions. Every installed copy has these built in, so they can't move. */

/** The Worker in server/. */
export const SERVER_URL = 'https://debate-autopilot.kevinlu-email.workers.dev'

/** The public repository that holds the downloads. The source repository stays private. */
export const RELEASES_REPO = 'coderinblack08/debate-autopilot-releases'
export const RELEASES_URL = `https://github.com/${RELEASES_REPO}/releases/latest`
export const MANIFEST_URL = `${RELEASES_URL}/download/latest.json`
