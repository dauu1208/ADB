import {defineConfig} from 'vite';

// /api/* is forwarded to the Node API in ./server (npm start, port 3001).
export default defineConfig({
  server: {
    host: '127.0.0.1',
    proxy: {'/api': {target: 'http://127.0.0.1:3001', changeOrigin: true}},
  },
  preview: {
    proxy: {'/api': {target: 'http://127.0.0.1:3001', changeOrigin: true}},
  },
});
