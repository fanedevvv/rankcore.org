'use strict';

// Routes:
//   GET /internal/guild/:id/emojis
//
// Custom emojis the bot can use in that server: the server's own emojis and the
// bot's application emojis (usable everywhere). Used by dashboard emoji pickers.

const { Router } = require('express');

const APP_EMOJI_TTL = 10 * 60 * 1000;
let appEmojiCache = { at: 0, list: [] };

function serialize(e) {
  const animated = !!e.animated;
  return {
    id: e.id,
    name: e.name,
    animated,
    tag: `<${animated ? 'a' : ''}:${e.name}:${e.id}>`,
    url: `https://cdn.discordapp.com/emojis/${e.id}.${animated ? 'gif' : 'png'}?size=64`,
  };
}

async function getAppEmojis(client) {
  if (Date.now() - appEmojiCache.at < APP_EMOJI_TTL) return appEmojiCache.list;
  try {
    const emojis = await client.application.emojis.fetch();
    appEmojiCache = { at: Date.now(), list: [...emojis.values()].map(serialize).sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (err) {
    console.warn('[internal /emojis] app emojis:', err.message);
  }
  return appEmojiCache.list;
}

module.exports = (client) => {
  const router = Router();

  router.get('/internal/guild/:id/emojis', async (req, res) => {
    try {
      const guild = client.guilds.cache.get(req.params.id);
      const server = guild
        ? [...guild.emojis.cache.values()]
            .filter(e => e.available !== false)
            .map(serialize)
            .sort((a, b) => a.name.localeCompare(b.name))
        : [];
      res.json({ server, bot: await getAppEmojis(client) });
    } catch (err) {
      console.error('[internal /emojis]', err);
      res.status(500).json({ error: 'Failed to fetch emojis' });
    }
  });

  return router;
};
