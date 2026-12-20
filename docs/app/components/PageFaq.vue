<template>
  <section id="faq" class="section">
    <div class="container">
      <SplitText
        as="p"
        text="Frequently asked"
        :stagger="0.02"
        class="text-primary sm:text-lg"
      />
      <SplitText
        as="h2"
        text="Questions"
        :delay="0.2"
        class="text-dark mb-4 text-3xl xs:text-4xl sm:text-5xl"
      />

      <FaqItem
        v-for="(item, index) in faq"
        :key="index"
        :frage="item.frage"
        :antwort="item.antwort"
        :index="index"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
const faq = [
  {
    frage: "Is LokalBoards really free?",
    antwort:
      "<p>Yes. It is open source under the MIT licence, with no paid tier, no seat limit and no feature held back — a team of five and a team of five hundred run the same build. It costs you what the server it runs on costs.</p>",
  },
  {
    frage: "Where is my data stored?",
    antwort:
      "<p>In your own MySQL database, on your own machine. LokalBoards does not phone home and has no telemetry. What leaves your server is what you or your people set in motion: e-mail through your SMTP server, the webhooks you set up, your identity provider if you use single sign-on, Trello while a board is brought over from it, and, when someone connects an app such as ChatGPT, the description that app publishes of itself.</p>",
  },
  {
    frage: "Do I need to set up a database?",
    antwort:
      "<p>Not to get started. The Docker image carries its own MySQL, so a single <code>docker run</code> gives you a working instance with nothing else to install.</p><p>For anything long-lived a separate database is the better arrangement — it can be backed up, upgraded and monitored on its own schedule. Point <code>NUXT_MYSQL_HOST</code> at it and the built-in one never starts.</p>",
  },
  {
    frage: "Can people sign in with the accounts they already have?",
    antwort:
      "<p>Yes, with single sign-on against the identity provider your organisation already runs: Entra ID, Google Workspace, Okta, Keycloak, Authentik, Auth0, ADFS, Shibboleth, or anything else that speaks OpenID Connect or SAML 2.0. Accounts are created on first sign-in, and anyone already using the instance is linked to their existing account by e-mail address, so nobody loses their boards.</p><p>It is part of the same free build as everything else, with no edition to buy for it. The <a href=\"/docs/single-sign-on\">single sign-on guide</a> goes through the providers one by one.</p>",
  },
  {
    frage: "Can signing in ask for more than a password?",
    antwort:
      "<p>Yes. With two-factor sign-in, a six-digit code goes to the account's e-mail address after the password and has to be typed in as well, so a password that got out is not enough on its own. There is no app to install: it comes through the mail server the instance already uses.</p><p>Anybody can switch it on for their own account, an administrator can require it of one account, and the instance can require it of every account. The <a href=\"/docs/two-factor-sign-in\">two-factor guide</a> has the details.</p>",
  },
  {
    frage: "How do AI agents fit in?",
    antwort:
      "<p>LokalBoards ships a Model Context Protocol server, so an assistant can read a board, create and move cards, write comments and set due dates. It gets in with an API key you issue or, for clients such as ChatGPT that take no key, by sending you to your own instance to sign in and allow it. Either can be revoked at any time.</p><p>Both can be limited to reading: a read-only key or connection can look but never change anything. Agent accounts are marked with their own icon, so it is always clear who did what.</p>",
  },
  {
    frage: "What happens if we delete something by accident?",
    antwort:
      "<p>Nothing is gone straight away. A board, an area or a card that is taken off is archived, not destroyed: <strong>⋮ › Recently archived</strong> lists it and puts it back exactly as it was, cards, comments and attachments included. The archive keeps things for 30 days, or as long as whoever runs the instance sets with <code>NUXT_ARCHIVE_RETENTION_DAYS</code> — 0 keeps them for ever.</p><p>For anything beyond that, backups are yours to arrange, and there is nothing special to it: the data is an ordinary MySQL database and the attachments are ordinary files, so whatever you already back up with will do. Restoring is the same in reverse — put the database back and the attachments with it.</p>",
  },
  {
    frage: "Can we take our data with us?",
    antwort:
      "<p>Whenever you like, in a form you can read. <strong>⋮ › Export board</strong> downloads a board as a zip: one JSON file with every area and card — descriptions, labels, due dates, the people on each, comments and history — and the attachments beside it. <strong>⋮ › Export as spreadsheet</strong> gives the cards as a CSV file for Excel, Numbers or LibreOffice, and My work, your cards from every board, comes as one too.</p><p>An administrator can take the whole instance at once: every board, every file and the database, in one zip.</p>",
  },
  {
    frage: "Can I bring my boards over from Trello, Wekan or Nextcloud Deck?",
    antwort:
      "<p>Yes. Paste a link to a public Trello board, or choose the export file Trello, Wekan or Nextcloud Deck writes — which is how a private Trello board comes over — and LokalBoards recreates the boards: lists, cards, descriptions, checklists, labels, due dates, comments and what was already done, and the attachments wherever the export makes that possible.</p>",
  },
  {
    frage: "Which languages are available?",
    antwort:
      "<p>Eleven: English, German, French, Spanish, Italian, Dutch, Polish, Ukrainian, Portuguese, Czech and Uzbek. Translations are community-improvable — each language is a single JSON file, and corrections are welcome as a pull request. Uzbek arrived as one.</p>",
  },
];

// The structured data the copied component used to emit per question, as one
// FAQPage block for the whole list. This is what Google's FAQ rich result
// expects, and it avoids pulling in the @nuxtjs/seo bundle — which this site
// dropped because it depends on `image-size`, still carrying two unpatched
// high-severity advisories.
useHead({
  script: [
    {
      type: "application/ld+json",
      innerHTML: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: faq.map((item) => ({
          "@type": "Question",
          name: item.frage,
          acceptedAnswer: {
            "@type": "Answer",
            // Rich results want the answer as text, not markup.
            text: item.antwort.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
          },
        })),
      }),
    },
  ],
});
</script>
