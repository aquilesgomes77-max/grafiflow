// Serve os ícones PNG do PWA (embutidos em _icones.js).
const ICONES = require("./_icones");

module.exports = (req, res) => {
  const nome = (req.query && req.query.nome) || "icon-512";
  const dados = ICONES[nome];
  if (!dados) {
    res.status(404).send("Ícone não encontrado");
    return;
  }
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.status(200).send(Buffer.from(dados, "base64"));
};
