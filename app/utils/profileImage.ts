// Old database rows can contain '/', an empty string, or an unsupported host.
// Never ask the Next image optimizer to decode an HTML page as an avatar.
export function profileImage(source?: string | null): string {
  if (source?.startsWith('/') && !source.startsWith('//') && /\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(source)) return source;
  try {
    const url = new URL(source ?? '');
    if (url.protocol === 'https:' && url.hostname === 'lh3.googleusercontent.com') return url.toString();
  } catch { /* Use the bundled avatar for missing or invalid URLs. */ }
  return '/default_image2.png';
}
