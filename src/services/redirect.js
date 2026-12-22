export function restoreRedirect(browserWindow) {
  const redirect = browserWindow.sessionStorage.getItem('gconfeitaria:redirect')
  // Reject protocol-relative URLs so a saved redirect cannot leave this origin.
  if (redirect && redirect.startsWith('/') && !redirect.startsWith('//')) {
    browserWindow.sessionStorage.removeItem('gconfeitaria:redirect')
    browserWindow.history.replaceState(null, '', redirect)
  }
}
