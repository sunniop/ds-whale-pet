/**
 * Browser half of dsh-pet-link.
 *
 * The Host half already created the Session and queued the prompt, so this page
 * has one job left: if the GUI happens to be open, scroll it to that Session.
 * Nothing depends on this running — closing the window no longer breaks the
 * pet, it only means the new conversation is waiting when you open DSH again.
 *
 * Nothing is rendered; the plugin contributes no slot.
 */
window.__ModuleLoader__.load({
  id: 'dsh-pet-link',
  factory(require) {
    const POLL_MS = 900
    const ENDPOINT = '/pet-link/pending'

    /**
     * @param ctx - Client plugin context.
     */
    function apply(ctx) {
      let stopped = false

      const reveal = (sessionId) => {
        const navigation = ctx.get('uiWorkspace')
        if (navigation === undefined) return
        try {
          navigation.openSession(sessionId)
        } catch (error) {
          console.warn('dsh-pet-link: could not reveal the new Session:', error)
        }
      }

      const poll = async () => {
        if (stopped) return
        try {
          const response = await fetch(ENDPOINT, { cache: 'no-store', headers: { accept: 'application/json' } })
          if (!response.ok) return
          const payload = await response.json()
          const request = payload?.request
          if (request === null || request === undefined || stopped) return
          if (typeof request.sessionId === 'string') reveal(request.sessionId)
        } catch {
          // The Host may be restarting; the next tick retries.
        }
      }

      ctx.effect(() => {
        const timer = setInterval(poll, POLL_MS)
        void poll()
        return () => {
          stopped = true
          clearInterval(timer)
        }
      }, 'dsh-pet-link: mailbox poll')
    }

    return { inject: [], apply }
  },
})