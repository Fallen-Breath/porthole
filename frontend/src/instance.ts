const productName = 'Porthole'
export const instanceName = document.documentElement.dataset.portholeInstanceName
export const siteName = instanceName || productName

export function pageTitle(subject?: string) {
  if (subject) return `${subject} - ${siteName}`
  return instanceName ? `${productName} - ${instanceName}` : productName
}
