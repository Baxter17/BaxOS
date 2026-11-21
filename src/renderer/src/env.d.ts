import type { BaxApi } from '../../shared/types'

declare global {
  interface Window {
    bax: BaxApi
  }
}
