export const plainText = 'Plain Text'

export function validPattern(key: string) {
  if (key.startsWith('/')) return key.slice(1).split('/').every(part => part && part !== '.' && part !== '..')
  const extension = key.startsWith('*.')
  const value = extension ? key.slice(2) : key
  return !!value && !/[/*?]/.test(value) && value !== '.' && value !== '..' && (!extension || !value.endsWith('.'))
}
