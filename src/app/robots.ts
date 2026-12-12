export const dynamic = "force-static";

export default function robots() {
  // A named crawler group does not inherit the wildcard group's exclusions.
  const privatePaths = ["/admin/", "/api/", "/account/"];
  return {
    rules: [
      { userAgent: "MJ12bot", disallow: "/" },
      { userAgent: "SemrushBot", allow: "/", disallow: [...privatePaths, "/login"] },
      { userAgent: "*", allow: "/", disallow: privatePaths },
    ],
    sitemap: "https://hskkit.com/sitemap.xml",
  };
}
