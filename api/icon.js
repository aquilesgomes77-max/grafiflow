// Serve os ícones PNG do PWA (embutidos em _icones.js).
const ICONES = require("./_icones");

// Allowlist fechada: qualquer outro nome (ex.: __proto__, constructor) é 404.
const PERMITIDOS = new Set([
  "icon-192",
  "icon-512",
  "icon-maskable-192",
  "icon-maskable-512",
  "apple-touch-icon",
  "favicon-64",
]);

module.exports = (req, res) => {
  const nome = (req.query && req.query.nome) || "icon-512";
  const dados = PERMITIDOS.has(nome) ? ICONES[nome] : undefined;
  if (!dados) {
    res.status(404).send("Ícone não encontrado");
    return;
  }
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.status(200).send(Buffer.from(dados, "base64"));
};
