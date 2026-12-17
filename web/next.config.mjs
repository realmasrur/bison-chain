const node = (process.env.NODE_URL || "http://localhost:8080").replace(/\/$/, "");
export default { async rewrites() { return [{ source: "/api/:path*", destination: `${node}/api/:path*` }]; } };
