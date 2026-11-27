export function productOrderUrl(whatsapp, product) {
  const name = product.name?.trim();
  if (!name || !/^55\d{10,11}$/.test(whatsapp)) return null;

  const size = product.size?.trim();
  const item = size ? name + ' (' + size + ')' : name;
  const message = 'Olá! Gostaria de pedir ' + item +
    ', que vi no catálogo da Farmafórmula Tianguá. Podem confirmar a disponibilidade?';

  return 'https://wa.me/' + whatsapp + '?text=' + encodeURIComponent(message);
}
