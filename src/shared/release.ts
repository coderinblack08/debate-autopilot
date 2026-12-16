/** Where released apps find the server and new versions. Every installed copy has these built in, so they can't move. */

/** The Worker in server/. */
export const SERVER_URL = 'https://debate-autopilot.kevinlu-email.workers.dev'

/** This repository, whose releases hold the downloads. It has to stay public for updates to work. */
export const RELEASES_REPO = 'coderinblack08/debate-autopilot'
export const RELEASES_URL = `https://github.com/${RELEASES_REPO}/releases/latest`
export const MANIFEST_URL = `${RELEASES_URL}/download/latest.json`
