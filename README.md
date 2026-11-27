# Farmafórmula Tianguá

Site institucional da unidade de Tianguá com catálogo público e painel em `/admin/`. A abertura usa um frasco 3D procedural com WebGL. A imagem WebP serve como alternativa para navegadores sem WebGL e para a preferência de movimento reduzido.

## Desenvolvimento

Use Node.js 24.

```sh
npm ci
npm run dev
```

O endereço local padrão é `http://localhost:4173`. Para testar o painel, defina `ADMIN_PASSWORD` com pelo menos 16 caracteres no ambiente local. O desenvolvimento salva arquivos locais em `.local-data/`. `/healthz` verifica se o processo está respondendo.

## Render

`render.yaml` declara o serviço Node no plano gratuito. A branch de deploy é `main`, com `npm ci`, `npm start` e verificação em `/healthz`. No dashboard do serviço, as variáveis são:

| Variável | Valor |
| --- | --- |
| `NODE_VERSION` | `24.14.1` |
| `GITHUB_DATA_REPOSITORY` | `iamnothuman7/farmaformula-tiangua-dados` |
| `GITHUB_DATA_TOKEN` | Token refinado do GitHub, restrito ao repositório privado de dados, com leitura e escrita em Contents. |
| `ADMIN_PASSWORD` | Senha do painel com pelo menos 16 caracteres, definida no Render. |

O serviço também aceita uma chave SSH exclusiva do repositório privado de dados. Nesse caso, use o segredo `GITHUB_DATA_SSH_KEY_B64` com a chave privada OpenSSH em Base64. O acesso usa o host SSH oficial do GitHub na porta 443.

O repositório privado mantém os dados entre reinícios do Render. Rascunhos ficam acessíveis pelo painel. O site público retorna apenas itens publicados, com fotos convertidas para WebP no envio. O plano gratuito pode demorar para responder à primeira visita após ficar inativo. [Documentação do plano gratuito](https://render.com/docs/free) · [Permissões de tokens do GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)

## Referências visuais

- Marca, imagem institucional da loja e canais de atendimento. [Farmafórmula Tianguá](https://bio.site/farmaformulatiangua)
- Retrato de Luciana Fraga e participação no Saber FACIBI. Os fundos foram removidos com ImageGen, a partir das imagens publicadas. [Retrato original](https://www.instagram.com/reel/DgNXr0MhC_1/) · [Foto do evento](https://www.instagram.com/p/DgPwQmLpdUc/?img_index=2)
- Cena da entrega. A pose de Luciana com a palma aberta foi produzida no ImageGen a partir do retrato original. O frasco renderizado pelo site pousa sobre a mão no fim da rolagem.
- Capa de compartilhamento. O ImageGen combinou a marca da unidade, o frasco marfim, órbitas em fundo verde e o título “O cuidado toma forma.” A imagem final é `assets/capa-compartilhamento-a0a39890.jpg` em 1600 × 900. O endereço `/compartilhar` entrega a prévia atual em um link novo.
- Frasco ilustrativo. O modelo procedural é usado na animação. A imagem alternativa foi criada no ImageGen a partir do pedido de um frasco de farmácia marfim em fundo transparente, com tampa estriada e rótulo claro para receber a marca da unidade.
- Experiência de rolagem e movimento usada como referência criativa. [Vídeo de referência](https://vt.tiktok.com/ZSsSXMeRP/)
- Three.js 0.187.0, Instrument Serif e Manrope. As respectivas licenças estão em `assets/`.
