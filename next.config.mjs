/** @type {import('next').NextConfig} */
export default {
  turbopack: { root: import.meta.dirname },
  async headers() {
    // Cross-origin isolation lets the in-browser voice models use several CPU threads.
    return [{
      source: '/:path*',
      headers: [
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    }];
  },
};
