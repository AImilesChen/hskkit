export const siteName = "HSKKit";
export const siteUrl = "https://hskkit.com/";

export const siteOrganization = {
  "@type": "Organization",
  "@id": `${siteUrl}#organization`,
  name: siteName,
  url: siteUrl,
  logo: `${siteUrl}icon.png`,
} as const;

export const siteIdentitySchema = {
  "@context": "https://schema.org",
  "@graph": [
    siteOrganization,
    {
      "@type": "WebSite",
      "@id": `${siteUrl}#website`,
      name: siteName,
      url: siteUrl,
      inLanguage: "en",
      publisher: { "@id": siteOrganization["@id"] },
    },
  ],
} as const;
