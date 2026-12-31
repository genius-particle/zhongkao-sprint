import { localOrigin, tabletViewports, withChromium } from './common.mjs'
import { checkHttp } from './http-check.mjs'
import { checkRoutes } from './routes-check.mjs'
import { checkPwa } from './pwa-check.mjs'
import { progress } from './progress.mjs'

const origin = localOrigin(process.argv[2])
const scenario = process.argv[3]
if (scenario === 'http') {
  await checkHttp(origin, JSON.parse(process.env.STUDY_TEST_INVITES)[0])
} else {
  const check = { routes: checkRoutes, pwa: checkPwa }[scenario]
  await withChromium(async browser => {
    for (const viewport of tabletViewports()) {
      progress('页面', viewport.width)
      await check(browser, origin, viewport)
    }
  })
}
