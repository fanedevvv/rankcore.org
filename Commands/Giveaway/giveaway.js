// Commands/Giveaway/giveaway.js
// /giveaway command + the shared message builders used by the button handler
// (Events/Others/giveaway.js), the end-of-giveaway poller (src/lib/cronJobs.js)
// and the dashboard (dashboard/routes/Giveaway/giveaway.js).

const {
  SlashCommandBuilder, EmbedBuilder, ButtonBuilder,
  ButtonStyle, ActionRowBuilder, MessageFlags, PermissionsBitField,
} = require('discord.js');
const ms = require('ms');
const Giveaway = require('../../Schemas/giveawaySchema');
const { E, parseEmoji } = require('../../Utils/emojis');

// ── Look ──────────────────────────────────────────────────────────────────────
const GW = E.gw;
const COLORS = { active: '#E05CFF', won: '#F5A524', none: '#4E5058', cancelled: '#ED4245', reroll: '#8B5CF6' };
const emojiImage = (tag) => {
  const m = /<a?:\w+:(\d+)>/.exec(tag || '');
  return m ? `https://cdn.discordapp.com/emojis/${m[1]}.png?size=128` : null;
};
const ts = (date, style = 'R') => `<t:${Math.floor(new Date(date).getTime() / 1000)}:${style}>`;
const mention = (u) => (typeof u === 'string' ? `<@${u}>` : String(u));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const messageLink = (g) => `https://discord.com/channels/${g.guildId}/${g.channelId}/${g.messageId}`;

// ── Shared builders (also exported for the poller and the dashboard) ──────────

/** Embed of a running giveaway. */
function buildEmbed({ prize, winnerCount, host, endTime, requiredRole, bonusRole, bonusEntries, description, giveawayId }) {
  const lines = [`## ${GW.gift} ${prize}`];
  if (description) lines.push(description);
  lines.push(
    '',
    `${GW.timer} **Ends** ${ts(endTime, 'R')} · ${ts(endTime, 'f')}`,
    `${GW.trophy} **${plural(winnerCount, 'winner', 'winners')}**`,
    `${GW.host} **Hosted by** ${mention(host)}`,
  );
  if (requiredRole) lines.push(`${GW.lock} **Required role** <@&${requiredRole.id}>`);
  if (bonusRole && bonusEntries > 0) lines.push(`${GW.bonus} **Bonus** <@&${bonusRole.id}> gets **+${bonusEntries} ${bonusEntries === 1 ? 'entry' : 'entries'}**`);
  lines.push('', `-# Press **Enter** to join · press it again to leave`);

  const embed = new EmbedBuilder()
    .setColor(COLORS.active)
    .setAuthor({ name: '🎉 GIVEAWAY' })
    .setDescription(lines.join('\n').slice(0, 4096))
    .setThumbnail(emojiImage(GW.gift))
    .setFooter({ text: giveawayId ? `ID ${giveawayId} • Ends` : 'Ends' })
    .setTimestamp(new Date(endTime));
  return embed;
}

/** Buttons under a running giveaway: Enter + live participant count. */
function buildRow(count) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('giveaway_enter').setLabel('Enter').setEmoji(parseEmoji(GW.gift)).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('giveaway_entries').setLabel(plural(count, 'participant', 'participants'))
      .setEmoji(parseEmoji(GW.ticket)).setStyle(ButtonStyle.Secondary).setDisabled(true),
  );
}

/** Embed that replaces the giveaway once it has been drawn. */
function buildEndedEmbed(g, winners) {
  const unique = new Set(g.entrants || []).size;
  const lines = [
    `## ${GW.party} Giveaway ended`,
    `### ${GW.gift} ${g.prize}`,
    '',
    winners.length
      ? `${GW.trophy} **${winners.length === 1 ? 'Winner' : 'Winners'}** ${winners.map(mention).join(', ')}`
      : `${GW.trophy} **No winner** — nobody entered`,
    `${GW.host} **Hosted by** ${mention(g.host)}`,
    `${GW.ticket} **${plural(unique, 'participant', 'participants')}**`,
  ];
  return new EmbedBuilder()
    .setColor(winners.length ? COLORS.won : COLORS.none)
    .setAuthor({ name: '🎉 GIVEAWAY' })
    .setDescription(lines.join('\n').slice(0, 4096))
    .setThumbnail(emojiImage(winners.length ? GW.trophy : GW.gift))
    .setFooter({ text: `ID ${g.giveawayId} • Ended` })
    .setTimestamp();
}

/** Disabled buttons shown on an ended giveaway. */
function buildEndedRow(count) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('giveaway_ended').setLabel('Giveaway ended').setEmoji(parseEmoji(GW.party)).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId('giveaway_entries').setLabel(plural(count, 'participant', 'participants')).setEmoji(parseEmoji(GW.ticket)).setStyle(ButtonStyle.Secondary).setDisabled(true),
  );
}

/** Winner announcement (pings the winners) with a link back to the giveaway. */
function buildWinnerMessage(g, winners, { reroll = false } = {}) {
  const who = winners.map(mention).join(', ');
  const embed = new EmbedBuilder()
    .setColor(reroll ? COLORS.reroll : COLORS.won)
    .setDescription([
      `### ${GW.trophy} ${reroll ? 'New winner' + (winners.length > 1 ? 's' : '') : 'Congratulations!'}`,
      `${who} won **${g.prize}**!`,
      `-# ${GW.host} Hosted by ${mention(g.host)}${reroll ? ' • rerolled' : ''} • contact the host to claim your prize`,
    ].join('\n'))
    .setThumbnail(emojiImage(GW.party));
  return {
    content: `${GW.party} ${who}`,
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('View giveaway').setEmoji(parseEmoji(GW.gift)).setURL(messageLink(g)),
    )],
    allowedMentions: { users: winners },
  };
}

/** Embed shown when an admin cancels a running giveaway. */
function buildCancelledEmbed(g) {
  return new EmbedBuilder()
    .setColor(COLORS.cancelled)
    .setAuthor({ name: '🎉 GIVEAWAY' })
    .setDescription(`## ${GW.lock} Giveaway cancelled\n### ${GW.gift} ${g.prize}\n\nThis giveaway was cancelled by an administrator.`)
    .setFooter({ text: `ID ${g.giveawayId} • Cancelled` })
    .setTimestamp();
}

function pick(pool, count) {
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const out = []; const seen = new Set();
  for (const id of shuffled) {
    if (!seen.has(id)) { seen.add(id); out.push(id); }
    if (out.length >= count) break;
  }
  return out;
}

async function endGiveaway(giveawayId, client, guildId) {
  const query = { giveawayId, hasEnded: false };
  if (guildId) query.guildId = guildId;
  const g = await Giveaway.findOne(query);
  if (!g) return { ok: false, error: 'Giveaway not found or already ended.' };

  const winners = pick(g.entrants, g.winners);

  // ── Mark as ended FIRST ───────────────────────────────────────────────────
  // Doing this before the Discord REST calls means that if the message fetch or
  // channel send fails (deleted message, missing perms, rate limit), the poller
  // will NOT pick this giveaway up again on the next 15-second tick and hammer
  // GET /channels/:id/messages/:id in an infinite loop.
  await Giveaway.updateOne({ giveawayId }, { hasEnded: true, winnersChosen: winners, drawnAt: new Date() });

  const ch = client.channels.cache.get(g.channelId) ||
             await client.channels.fetch(g.channelId).catch(() => null);

  if (ch) {
    try {
      const msg = ch.messages.cache.get(g.messageId) ?? await ch.messages.fetch(g.messageId);
      await msg.edit({ embeds: [buildEndedEmbed(g, winners)], components: [buildEndedRow(new Set(g.entrants).size)] });
    } catch (_) {}
    if (winners.length) await ch.send(buildWinnerMessage(g, winners)).catch(() => {});
  }

  return { ok: true, winners };
}

const reply = (interaction, text) => interaction.reply({ content: text, flags: MessageFlags.Ephemeral });

// ── Slash command ─────────────────────────────────────────────────────────────

module.exports = {
  data: new SlashCommandBuilder()
    .setName('giveaway').setDescription('Manage giveaways')
    .addSubcommand(sub => sub.setName('start').setDescription('Start a new giveaway')
      .addStringOption(o => o.setName('prize').setDescription('Prize').setRequired(true).setMaxLength(200))
      .addIntegerOption(o => o.setName('winners').setDescription('Number of winners').setRequired(true).setMinValue(1).setMaxValue(20))
      .addStringOption(o => o.setName('duration').setDescription('e.g. 30s, 5m, 2h, 1d').setRequired(true))
      .addStringOption(o => o.setName('description').setDescription('Extra description').setRequired(false).setMaxLength(1000))
      .addRoleOption(o => o.setName('required_role').setDescription('Role required to enter').setRequired(false))
      .addRoleOption(o => o.setName('bonus_role').setDescription('Role with bonus entries').setRequired(false))
      .addIntegerOption(o => o.setName('bonus_entries').setDescription('Bonus entry count').setRequired(false).setMinValue(1).setMaxValue(10))
      .addChannelOption(o => o.setName('channel').setDescription('Target channel').setRequired(false))
    )
    .addSubcommand(sub => sub.setName('reroll').setDescription('Reroll ended giveaway winners')
      .addStringOption(o => o.setName('giveaway_id').setDescription('Message ID').setRequired(true))
      .addIntegerOption(o => o.setName('winners').setDescription('Count to reroll').setRequired(false).setMinValue(1))
    )
    .addSubcommand(sub => sub.setName('edit').setDescription('Edit an active giveaway')
      .addStringOption(o => o.setName('giveaway_id').setDescription('Message ID').setRequired(true))
      .addStringOption(o => o.setName('prize').setDescription('New prize').setRequired(false).setMaxLength(200))
      .addIntegerOption(o => o.setName('winners').setDescription('New count').setRequired(false).setMinValue(1).setMaxValue(20))
      .addStringOption(o => o.setName('extend').setDescription('Extend by e.g. 1h').setRequired(false))
    )
    .addSubcommand(sub => sub.setName('end').setDescription('End a giveaway early')
      .addStringOption(o => o.setName('giveaway_id').setDescription('Message ID').setRequired(true))
    )
    .addSubcommand(sub => sub.setName('list').setDescription('List active giveaways')),

  async execute(interaction, client) {
    if (!interaction.member.permissions.has(PermissionsBitField.Flags.MentionEveryone))
      return reply(interaction, `${GW.lock} You need the **Mention Everyone** permission to manage giveaways.`);

    const sub = interaction.options.getSubcommand();
    try {

      if (sub === 'start') {
        const prize      = interaction.options.getString('prize');
        const winCount   = interaction.options.getInteger('winners');
        const duration   = interaction.options.getString('duration');
        const desc       = interaction.options.getString('description') ?? null;
        const reqRole    = interaction.options.getRole('required_role');
        const bonRole    = interaction.options.getRole('bonus_role');
        const bonEntries = interaction.options.getInteger('bonus_entries') ?? 0;
        const channel    = interaction.options.getChannel('channel') ?? interaction.channel;

        if (bonRole && bonEntries <= 0)
          return reply(interaction, `${GW.bonus} Set **bonus_entries** above 0 when you pick a bonus role.`);

        const timeMs = ms(duration);
        if (!timeMs || timeMs < 5000)
          return reply(interaction, `${GW.timer} Invalid duration. Minimum 5s — e.g. \`30s\`, \`5m\`, \`2h\`, \`1d\`.`);
        if (timeMs > ms('30d'))
          return reply(interaction, `${GW.timer} The maximum duration is **30 days**.`);

        const endTime = new Date(Date.now() + timeMs);
        const args = { prize, winnerCount: winCount, host: interaction.user, endTime, requiredRole: reqRole, bonusRole: bonRole, bonusEntries: bonEntries, description: desc };
        const msg = await channel.send({ embeds: [buildEmbed(args)], components: [buildRow(0)] });
        await msg.edit({ embeds: [buildEmbed({ ...args, giveawayId: msg.id })] }).catch(() => {});

        await Giveaway.create({
          giveawayId: msg.id, messageId: msg.id, channelId: channel.id,
          guildId: interaction.guild.id, prize, winners: winCount,
          endTime, host: interaction.user.id, entrants: [],
          requiredRole: reqRole?.id ?? null, bonusRole: bonRole?.id ?? null,
          bonusEntries: bonEntries, hasEnded: false, description: desc, createdVia: 'slash',
        });

        return reply(interaction, `${GW.party} Giveaway for **${prize}** started in ${channel} — ends ${ts(endTime, 'R')}.`);
      }

      if (sub === 'reroll') {
        const id = interaction.options.getString('giveaway_id');
        const g  = await Giveaway.findOne({ giveawayId: id, guildId: interaction.guild.id });
        if (!g)                 return reply(interaction, `${GW.gift} Giveaway not found.`);
        if (!g.hasEnded)        return reply(interaction, `${GW.timer} This giveaway hasn't ended yet.`);
        if (!g.entrants.length) return reply(interaction, `${GW.ticket} Nobody entered this giveaway.`);

        const count   = interaction.options.getInteger('winners') ?? g.winners;
        const winners = pick(g.entrants, count);
        const ch      = client.channels.cache.get(g.channelId) || await client.channels.fetch(g.channelId).catch(() => null);
        if (ch) await ch.send(buildWinnerMessage(g, winners, { reroll: true })).catch(() => {});
        await Giveaway.updateOne({ giveawayId: id }, { winnersChosen: winners });
        return reply(interaction, `${GW.trophy} Rerolled! New winner${winners.length > 1 ? 's' : ''}: ${winners.map(mention).join(', ')}`);
      }

      if (sub === 'edit') {
        const id      = interaction.options.getString('giveaway_id');
        const prize   = interaction.options.getString('prize');
        const winners = interaction.options.getInteger('winners');
        const extend  = interaction.options.getString('extend');
        if (!prize && !winners && !extend)
          return reply(interaction, 'Provide at least one field to edit.');

        const g = await Giveaway.findOne({ giveawayId: id, guildId: interaction.guild.id, hasEnded: false });
        if (!g) return reply(interaction, `${GW.gift} Active giveaway not found.`);

        const upd = {};
        if (prize)   upd.prize   = prize;
        if (winners) upd.winners = winners;
        if (extend) {
          const extMs = ms(extend);
          if (!extMs) return reply(interaction, `${GW.timer} Invalid extension — e.g. \`1h\`.`);
          upd.endTime = new Date(g.endTime.getTime() + extMs);
        }

        const updated = await Giveaway.findOneAndUpdate({ giveawayId: id }, upd, { new: true });
        const ch = client.channels.cache.get(g.channelId) || await client.channels.fetch(g.channelId).catch(() => null);
        if (ch) {
          try {
            const msg = ch.messages.cache.get(g.messageId) ?? await ch.messages.fetch(g.messageId);
            const e   = buildEmbed({
              prize: updated.prize, winnerCount: updated.winners, host: updated.host, endTime: updated.endTime,
              requiredRole: updated.requiredRole ? { id: updated.requiredRole } : null,
              bonusRole: updated.bonusRole ? { id: updated.bonusRole } : null,
              bonusEntries: updated.bonusEntries, description: updated.description, giveawayId: msg.id,
            });
            await msg.edit({ embeds: [e], components: [buildRow(new Set(updated.entrants).size)] });
          } catch (_) {}
        }
        return reply(interaction, `${GW.gift} Giveaway updated!`);
      }

      if (sub === 'end') {
        const result = await endGiveaway(interaction.options.getString('giveaway_id'), client, interaction.guild.id);
        if (!result.ok) return reply(interaction, result.error);
        return reply(interaction, `${GW.party} Giveaway ended${result.winners.length ? ' — winner' + (result.winners.length > 1 ? 's' : '') + ': ' + result.winners.map(mention).join(', ') : ' — nobody entered'}.`);
      }

      if (sub === 'list') {
        const active = await Giveaway.find({ guildId: interaction.guild.id, hasEnded: false }).sort({ endTime: 1 }).limit(10);
        if (!active.length) return reply(interaction, `${GW.gift} No active giveaways right now.`);
        const embed = new EmbedBuilder().setColor(COLORS.active)
          .setDescription([`## ${GW.gift} Active giveaways`, ...active.map((g) =>
            `${GW.timer} **${g.prize}** — ends ${ts(g.endTime, 'R')}\n-# ${GW.ticket} ${plural(new Set(g.entrants).size, 'participant', 'participants')} · ID \`${g.giveawayId}\` · [jump](${messageLink(g)})`,
          )].join('\n'));
        return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      }

    } catch (err) {
      console.error('[Giveaway Command]', err);
      const fn = (interaction.replied || interaction.deferred) ? interaction.followUp.bind(interaction) : interaction.reply.bind(interaction);
      fn({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  },
};

module.exports.endGiveaway         = endGiveaway;
module.exports.buildActiveEmbed    = buildEmbed;
module.exports.buildEntryRow       = buildRow;
module.exports.buildEndedEmbed     = buildEndedEmbed;
module.exports.buildEndedRow       = buildEndedRow;
module.exports.buildWinnerMessage  = buildWinnerMessage;
module.exports.buildCancelledEmbed = buildCancelledEmbed;
module.exports.pickWinners         = pick;
