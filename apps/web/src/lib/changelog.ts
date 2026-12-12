export type ChangelogHighlight = {
  title: string;
  body: string;
};

import { appCodename, appDate } from "@/lib/version";

export type ChangelogEntry = {
  version: string;
  codename?: string;
  date: string;
  summary: string;
  highlights: ChangelogHighlight[];
  /** Japanese text of the entry, shown on /ja/changelog (entries without it show English). */
  ja?: { summary: string; highlights: ChangelogHighlight[] };
};

/** The entry in the visitor's language: its Japanese text on /ja when it has one. */
export function localizeChangelogEntry(entry: ChangelogEntry, locale: string): ChangelogEntry {
  return locale === "ja" && entry.ja ? { ...entry, ...entry.ja } : entry;
}

export const changelogEntries: ChangelogEntry[] = [
  {
    version: "8.0.5",
    codename: appCodename,
    date: "2026-12-12",
    summary:
      "GPT-6.3 Astra, DeepSeek V4.1 Flash at its regular rate, a sign-in page that names the app, and Flixa App 0.14.0.",
    highlights: [
      {
        title: "GPT-6.3 Astra",
        body: "Added GPT-6.3 Astra, OpenAI's new flagship. It is a Tier 5 model like GPT-6.2 Astra: each token counts 16×. It is available on Plus and higher, in chat, Flixa and Deni Run. GPT-6.2 Astra stays in the model list.",
      },
      {
        title: "DeepSeek V4.1 Flash is Tier 2",
        body: "DeepSeek V4.1 Flash now counts 2× per token, like GPT-6.1 Terra. The 1× it launched with was an introductory rate that ended on December 11. It stays included in the Free plan.",
      },
      {
        title: "Sign-in approval names the app",
        body: "The page that approves a Flixa sign-in now says which app asked: Flixa App, the Flixa CLI, Flixa for VS Code or Flixa for Zed. Compare the code on the page with the one the app shows, as before.",
      },
      {
        title: "Up to 100 saved memories",
        body: "An account keeps up to 100 saved memories. At the limit, adding one by hand is refused and memories are no longer saved automatically until you delete some under Settings.",
      },
      {
        title: "Flixa App 0.14.0",
        body: "Open a sub-agent's call in a thread to read its own conversation: its task, what it wrote and its tool calls. An opened shell call shows its whole command. Click a usage meter to read the usage again, and the notification of a finished run says what the reply ended with.",
      },
    ],
    ja: {
      summary:
        "GPT-6.3 Astra を追加しました。DeepSeek V4.1 Flash は通常のレートになり、サインインの承認ページにアプリ名が表示され、Flixa App 0.14.0 を公開しました。",
      highlights: [
        {
          title: "GPT-6.3 Astra",
          body: "OpenAI の新しいフラッグシップ、GPT-6.3 Astra を追加しました。GPT-6.2 Astra と同じ Tier 5 のモデルで、1 トークンは 16 倍で数えます。Plus 以上のプランで、チャット、Flixa、Deni Run からご利用いただけます。GPT-6.2 Astra も引き続きお使いいただけます。",
        },
        {
          title: "DeepSeek V4.1 Flash は Tier 2 に",
          body: "DeepSeek V4.1 Flash は、GPT-6.1 Terra と同じく 1 トークンを 2 倍で数えるようになりました。提供開始時の 1 倍は 12 月 11 日までの導入レートでした。Free プランでも引き続きご利用いただけます。",
        },
        {
          title: "サインインの承認ページにアプリ名を表示",
          body: "Flixa のサインインを承認するページに、サインインを求めたアプリ(Flixa App、Flixa CLI、Flixa for VS Code、Flixa for Zed)の名前が表示されるようになりました。これまでどおり、ページのコードがアプリに表示されたコードと同じかをご確認ください。",
        },
        {
          title: "保存できるメモリは 100 件まで",
          body: "1 つのアカウントで保存できるメモリは 100 件までになりました。上限に達すると、手動での追加はできず、自動での保存も止まります。「設定」から不要なメモリを削除すると、また保存されます。",
        },
        {
          title: "Flixa App 0.14.0",
          body: "スレッドでサブエージェントの呼び出しを開くと、そのタスク、書いた内容、ツールの呼び出しを読めるようになりました。シェルの呼び出しを開くと、コマンドの全文が表示されます。使用量のメーターをクリックすると最新の使用量を読み込み、完了の通知には返信の最後の内容が表示されます。",
        },
      ],
    },
  },
  {
    version: "8.0.4",
    codename: appCodename,
    date: "2026-12-03",
    summary:
      "Apps you sign in to no longer use up your API keys, opencode is set up with one command, and Flixa App runs OpenCode, Grok Build and Pi.",
    highlights: [
      {
        title: "Connected apps",
        body: "Signing in to Flixa for VS Code, the Flixa CLI, Flixa for Zed or Flixa App no longer takes one of your 5 API keys, and a sign-in no longer stops to ask you to revoke a key. Each app you sign in to is listed under Connected apps in Settings › API Keys, where you can disconnect it. The 5 API keys are now only the ones you create yourself, and the sign-ins you already had were moved to Connected apps. If more than 20 apps are connected, the one you have not used for the longest time is signed out.",
      },
      {
        title: "opencode in one command",
        body: "Flixa CLI 0.12.0 adds flixa opencode: after flixa login it adds Flixa and its current models to opencode, with no API key to create or paste. It writes the settings format of the opencode version you have, opencode 2 included, and flixa opencode unset removes it again. The setup guide in the help center shows the opencode 2 format for manual setup.",
      },
      {
        title: "Flixa App 0.12.0",
        body: "Flixa App now runs OpenCode, Grok Build and Pi beside Codex, Claude Code and Antigravity, each with its own sign-in and models. It can also set Flixa up in other tools for you: under Settings › Providers › Deni AI Flixa, Set up points Claude Code, Codex or OpenCode at Flixa with the app's sign-in, so they run on your Deni AI plan in a terminal too, and Remove undoes it.",
      },
    ],
    ja: {
      summary:
        "サインインしたアプリが API キーの枠を使わなくなりました。opencode はコマンド 1 つで設定でき、Flixa App で OpenCode、Grok Build、Pi が使えるようになりました。",
      highlights: [
        {
          title: "接続済みアプリ",
          body: "Flixa for VS Code、Flixa CLI、Flixa for Zed、Flixa App にサインインしても、5 つまでの API キーの枠を使わなくなりました。サインインの途中でキーの取り消しを求められることもありません。サインインしたアプリは「設定 › API キー」の「接続済みアプリ」に表示され、そこから接続を解除できます。5 つの API キーの枠は、ご自身で作成したキーだけのものになり、これまでのサインインは「接続済みアプリ」に移りました。接続済みのアプリが 20 を超えると、いちばん長く使っていないものからサインアウトされます。",
        },
        {
          title: "opencode をコマンド 1 つで設定",
          body: "Flixa CLI 0.12.0 に flixa opencode を追加しました。flixa login のあとに実行すると、Flixa と現在のモデルが opencode に追加されます。API キーを作成したり貼り付けたりする必要はありません。opencode 2 を含め、お使いのバージョンの設定形式で書き込み、flixa opencode unset で元に戻せます。ヘルプセンターの設定ガイドには、手動で設定する場合の opencode 2 の書き方を載せました。",
        },
        {
          title: "Flixa App 0.12.0",
          body: "Flixa App で、Codex、Claude Code、Antigravity に加えて OpenCode、Grok Build、Pi が使えるようになりました。それぞれのサインインとモデルをそのまま使います。ほかのツールへの Flixa の設定もアプリからできます。「設定 › Providers › Deni AI Flixa」の Set up を押すと、アプリのサインインで Claude Code、Codex、OpenCode の接続先が Flixa になり、ターミナルでも Deni AI のプランで使えます。Remove で元に戻せます。",
        },
      ],
    },
  },
  {
    version: "8.0.3",
    codename: appCodename,
    date: "2026-12-02",
    summary:
      "DeepSeek V4.1 Flash on every plan, a model list with only the current model of each line, and Flixa App out of beta.",
    highlights: [
      {
        title: "DeepSeek V4.1 Flash",
        body: "Added DeepSeek V4.1 Flash, a Tier 1 model: each token counts 1×. It is included in the Free plan, has a context of 1M tokens and the reasoning efforts low, high and max, and is available in chat, Flixa and Deni Run.",
      },
      {
        title: "Only the current model of each line",
        body: "Claude Fable 5.1, Claude Fable 5, Claude Opus 5, Claude Sonnet 5, Gemini 3.8 Flash and Gemini 3.5 Flash Lite were retired. A chat or a Deni Run that was set to one of them now uses the default model. Claude Fable 5.2, Claude Opus 5.5, Claude Sonnet 5.5 and Claude Haiku 5.5 stay, as do the GPT models.",
      },
      {
        title: "Flixa App 0.11.0",
        body: "Flixa App, the desktop app for coding agents, is no longer a beta. Version 0.11.0 connects your MCP servers, lets Flixa's agent search the web and ask you questions, and can sandbox the agent's shell commands on Windows. Download it for Windows, macOS and Linux at deniai.app/flixa-app.",
      },
    ],
    ja: {
      summary:
        "DeepSeek V4.1 Flash をすべてのプランに追加しました。モデルは各系列の最新のものだけになり、Flixa App はベータ版ではなくなりました。",
      highlights: [
        {
          title: "DeepSeek V4.1 Flash",
          body: "DeepSeek V4.1 Flash を追加しました。ティア 1 のモデルで、1 トークンのカウントは 1 倍です。Free プランでもご利用いただけます。コンテキストは 100 万トークンで、推論の強さは low、high、max から選べます。チャット、Flixa、Deni Run で使えます。",
        },
        {
          title: "各系列の最新モデルだけに",
          body: "Claude Fable 5.1、Claude Fable 5、Claude Opus 5、Claude Sonnet 5、Gemini 3.8 Flash、Gemini 3.5 Flash Lite は提供を終了しました。チャットや Deni Run でこれらを選んでいた場合は、既定のモデルに切り替わります。Claude Fable 5.2、Claude Opus 5.5、Claude Sonnet 5.5、Claude Haiku 5.5 と GPT の各モデルは、引き続きご利用いただけます。",
        },
        {
          title: "Flixa App 0.11.0",
          body: "コーディングエージェント用のデスクトップアプリ Flixa App は、ベータ版ではなくなりました。バージョン 0.11.0 では、MCP サーバーに接続できるようになり、Flixa のエージェントがウェブを検索したり、ユーザーに質問したりできるようになりました。Windows では、エージェントのシェルコマンドをサンドボックスの中で実行できます。Windows、macOS、Linux 版を deniai.app/flixa-app からダウンロードできます。",
        },
      ],
    },
  },
  {
    version: "8.0.2",
    codename: appCodename,
    date: "2026-11-28",
    summary:
      "A new Max plan where you choose what you pay each month, new Plus and Pro usage pools from December 1, and the end of Max Mode credit sales.",
    highlights: [
      {
        title: "Max plan",
        body: "Max has everything in Pro with a larger monthly pool, at an amount you choose from ¥1,200 to ¥3,000 in ¥100 steps: 20× Free's usage at ¥1,200, 28× at ¥2,000 and 33× at ¥3,000. Raising the amount takes effect right away: you pay the difference for the current billing period and your pool grows, while your usage so far and your renewal date stay the same. Lowering it takes effect at your next renewal. Max is billed monthly and is for individuals.",
      },
      {
        title: "Plus and Pro pools from December 1",
        body: "The monthly pool becomes 7× Free's on Plus (it was 10×) and 15× on Pro and Pro for Teams (it was 20×). A billing period that started before December 1, 2026 (00:00 in Japan) keeps the earlier pool until it ends: a monthly plan changes at its next renewal, and a yearly plan when its year ends. Free and Go are unchanged.",
      },
      {
        title: "Upgrades keep your usage",
        body: "Moving up to a higher plan with the same billing interval (monthly to monthly, or yearly to yearly) no longer starts a new billing period. Your usage so far and your renewal date stay, and the pool grows to the new plan's size. A monthly upgrade charges the difference between the two plans for the current period; a yearly one charges it for the time left in the year. Switching between monthly and yearly still starts a new billing period with a full pool.",
      },
      {
        title: "Max Mode credits are no longer sold",
        body: "Credits can no longer be bought and auto top-up no longer charges your card. Credits you already have keep working until they expire. If you need more usage every month, choose the Max plan.",
      },
    ],
    ja: {
      summary:
        "毎月の金額を自分で決められる Max プランを追加しました。12 月 1 日から Plus と Pro の利用枠が変わり、Max Mode のクレジットの販売を終了しました。",
      highlights: [
        {
          title: "Max プラン",
          body: "Max は Pro のすべての機能に、より大きな月間の利用枠が付くプランです。金額は ¥1,200 から ¥3,000 まで ¥100 刻みで選べます。利用枠は ¥1,200 で Free の 20 倍、¥2,000 で 28 倍、¥3,000 で 33 倍です。金額を上げるとすぐに反映され、現在の請求期間の差額をお支払いいただくと利用枠が増えます。これまでの使用量と更新日は変わりません。金額を下げた場合は、次回の更新から反映されます。Max は月額のみで、個人向けのプランです。",
        },
        {
          title: "12 月 1 日からの Plus と Pro の利用枠",
          body: "月間の利用枠は、Plus が Free の 7 倍（これまでは 10 倍）、Pro と Pro for Teams が 15 倍（これまでは 20 倍）になります。2026 年 12 月 1 日（日本時間 0:00）より前に始まった請求期間は、その期間が終わるまでこれまでの利用枠のままです。月額プランは次回の更新から、年額プランは 1 年の期間が終わってから変わります。Free と Go は変わりません。",
        },
        {
          title: "アップグレードしても使用量はそのまま",
          body: "請求の間隔が同じ上位プラン（月額から月額、年額から年額）へのアップグレードでは、新しい請求期間が始まらなくなりました。これまでの使用量と更新日は変わらず、利用枠が新しいプランの量に増えます。月額のアップグレードでは現在の期間についての 2 つのプランの差額が、年額では 1 年の残りの期間分の差額が請求されます。月額と年額の切り替えでは、これまでどおり新しい請求期間が始まり、利用枠を最初から使えます。",
        },
        {
          title: "Max Mode のクレジットの販売を終了",
          body: "クレジットの購入はできなくなり、自動チャージによる請求も行われません。お持ちのクレジットは、有効期限まで引き続きご利用いただけます。毎月もっと使いたい場合は、Max プランをお選びください。",
        },
      ],
    },
  },
  {
    version: "8.0.1",
    codename: appCodename,
    date: "2026-11-25",
    summary:
      "New GPT-6.2 and GPT-6.1 models, and usage tiers rebuilt around what each model costs to run.",
    highlights: [
      {
        title: "New models",
        body: "Added GPT-6.2 Astra, GPT-6.2 Sol and GPT-6.1 Terra. GPT-6.1 Terra is included in the Free plan. GPT-6 Astra, GPT-6 Sol and GPT-6.1 Sol were retired.",
      },
      {
        title: "Five usage tiers instead of ten",
        body: "Each token now counts 1× on Tier 1, 2× on Tier 2, 4× on Tier 3, 8× on Tier 4 and 16× on Tier 5. Tiers follow what each model costs to run, and a model has the same tier in chat, Flixa and Deni Run.",
      },
      {
        title: "What each model counts now",
        body: "Most larger models use more of your pool per token than before. Claude Haiku 5.5, GPT-6 Luna and Gemini 3.5 Flash Lite count 1×. GPT-6.1 Terra and Gemini 3.8 Flash count 2×. Claude Sonnet 5.5, Claude Sonnet 5 and GPT-6.2 Sol count 4×. Claude Opus 5.5 and Claude Opus 5 count 8×. Claude Fable 5.2, Claude Fable 5.1, Claude Fable 5 and GPT-6.2 Astra count 16×. The launch discounts on Claude Opus 5.5 and Claude Fable 5.2 still apply until December 1.",
      },
    ],
    ja: {
      summary:
        "GPT-6.2 と GPT-6.1 の新しいモデルを追加し、使用量のティアを各モデルの実行コストに合わせて作り直しました。",
      highlights: [
        {
          title: "新しいモデル",
          body: "GPT-6.2 Astra、GPT-6.2 Sol、GPT-6.1 Terra を追加しました。GPT-6.1 Terra は Free プランでもご利用いただけます。GPT-6 Astra、GPT-6 Sol、GPT-6.1 Sol は提供を終了しました。",
        },
        {
          title: "ティアを 10 段階から 5 段階に",
          body: "1 トークンのカウントは、ティア 1 が 1 倍、ティア 2 が 2 倍、ティア 3 が 4 倍、ティア 4 が 8 倍、ティア 5 が 16 倍です。ティアは各モデルの実行コストに合わせており、同じモデルはチャット、Flixa、Deni Run で同じティアになります。",
        },
        {
          title: "各モデルのカウント",
          body: "大きなモデルの多くは、これまでより 1 トークンあたりの利用枠を多く使います。Claude Haiku 5.5、GPT-6 Luna、Gemini 3.5 Flash Lite は 1 倍です。GPT-6.1 Terra と Gemini 3.8 Flash は 2 倍です。Claude Sonnet 5.5、Claude Sonnet 5、GPT-6.2 Sol は 4 倍です。Claude Opus 5.5 と Claude Opus 5 は 8 倍です。Claude Fable 5.2、Claude Fable 5.1、Claude Fable 5、GPT-6.2 Astra は 16 倍です。Claude Opus 5.5 と Claude Fable 5.2 のリリース記念割引は、12 月 1 日まで引き続き適用されます。",
        },
      ],
    },
  },
  {
    version: "8.0",
    codename: appCodename,
    date: appDate,
    summary:
      "The next Deni AI: a new design, Deni Run built in, usage that resets with your billing period, simpler public pages, more reliable message storage, and two-factor sign-in for password accounts.",
    highlights: [
      {
        title: "New design",
        body: "Deni AI has a rebuilt neutral workspace with clearer typography, a redesigned sidebar, chat home and settings layout, a coloured usage bar, and a split sign-in screen. You can choose colour theme presets in Settings > Appearance.",
      },
      {
        title: "Deni Run built in",
        body: "Deni Run now lives inside Deni AI: switch between Chat and Run in the sidebar to work with your teammates, routines and skills without a separate site. Your Run workspace uses your Deni AI account and spends the same monthly usage pool as chat.",
      },
      {
        title: "Usage follows your billing period",
        body: "On a paid plan, your usage pool now resets every month on the day your plan started instead of on the 1st, so every payment comes with a full pool. Upgrades take effect right away with a new billing period and a fresh pool. Downgrades take effect when the period you paid for ends.",
      },
      {
        title: "Simpler public pages",
        body: "The public site has a single-row header, a short footer and one column per page. The separate guides, use cases, about and models pages were retired.",
      },
      {
        title: "Message storage",
        body: "Each chat message is now stored on its own, so long conversations open faster and load older messages as you scroll.",
      },
      {
        title: "Two-factor sign-in for password accounts",
        body: "Accounts that sign in only with a password are asked to turn on two-factor authentication. Link Google or GitHub instead if you prefer.",
      },
      {
        title: "Fixes",
        body: "The settings layout no longer jumps between sections, chat and comparisons stay inside the screen on phones, and Run reaches conversations through each teammate.",
      },
    ],
    ja: {
      summary:
        "次の Deni AI です。新しいデザイン、Deni Run の統合、請求期間に合わせてリセットされる使用量プール、シンプルになった公開ページ、より確実なメッセージ保存、パスワードアカウントの 2 段階認証を含みます。",
      highlights: [
        {
          title: "新しいデザイン",
          body: "ニュートラルな配色をベースにデザインを刷新しました。文字を読みやすくし、サイドバー、チャットのホーム、設定レイアウト、色分けされた使用量バー、2 分割のサインイン画面を作り直しました。設定 > 外観 からカラーテーマのプリセットを選べます。",
        },
        {
          title: "Deni Run を統合",
          body: "Deni Run が Deni AI の中で使えるようになりました。サイドバーでチャットと Run を切り替え、別のサイトに移らずにチームメイト、ルーティン、スキルを使えます。Deni AI アカウントのまま利用でき、チャットと同じ毎月の利用枠を共有します。",
        },
        {
          title: "使用量プールが請求期間に連動",
          body: "有料プランの使用量プールは、毎月 1 日ではなく、プランを始めた日を基準に毎月リセットされるようになりました。お支払いごとに使用量プールをすべて使えます。アップグレードはすぐに反映され、新しい請求期間と新しい使用量プールが始まります。ダウングレードは、お支払い済みの期間が終わったときに反映されます。",
        },
        {
          title: "シンプルになった公開ページ",
          body: "公開サイトのヘッダーを 1 行に、フッターを短くし、各ページを 1 カラムにしました。ガイド、ユースケース、概要、モデルの各ページは廃止しました。",
        },
        {
          title: "メッセージの保存",
          body: "チャットのメッセージを 1 件ずつ保存するようにしました。長い会話もすばやく開き、古いメッセージはスクロールに合わせて読み込みます。",
        },
        {
          title: "パスワードアカウントの 2 段階認証",
          body: "パスワードだけでサインインしているアカウントには、2 段階認証の設定をお願いしています。代わりに Google または GitHub を連携することもできます。",
        },
        {
          title: "修正",
          body: "設定のセクションを切り替えるとレイアウトがずれる問題、スマートフォンでチャットや比較が画面からはみ出す問題を修正し、Run では会話をチームメイトごとに開けるようにしました。",
        },
      ],
    },
  },
  {
    version: "7.11",
    codename: "Thunder Dragon",
    date: "2026-10-29",
    summary:
      "One usage pool across Deni AI, Flixa, and Deni Run, a new Go plan with prepaid Max Mode credits, team domains, interactive answers, and a faster app.",
    highlights: [
      {
        title: "One usage pool",
        body: "Deni AI chat, Flixa, and Deni Run now share one monthly usage pool per plan, shown as a single bar colored by product. Usage is measured in units, and guests get 1M units to try Deni AI. Deni Run can sign in with your Deni AI account.",
      },
      {
        title: "Go plan and Max Mode credits",
        body: "The Max plans are replaced by Go, a low-cost plan with three times the Free usage, no ads, and more models. Max Mode now spends prepaid credits, bought in packs, as a custom amount, or with auto top-up, that last 180 days and are shared across a team. Lifetime plans have been retired, and visitors from Japan see prices in yen.",
      },
      {
        title: "Team domains",
        body: "Teams on Pro for Teams can verify their email domain with a DNS record. Coworkers on that domain can then sign up and join the team automatically or after an admin approves their request.",
      },
      {
        title: "Pro for Teams",
        body: "Team projects and the audit log are now part of Pro for Teams, alongside per-seat billing and centralized member management.",
      },
      {
        title: "Interactive answers",
        body: "Answers can include interactive charts, tables, calculators, checklists, timelines, and quizzes. Switch between Rich and Simple in Settings > Appearance.",
      },
      {
        title: "Faster app",
        body: "Deni AI moved to a new web framework that sends less JavaScript and compresses responses, so pages load faster. You can also resize the sidebar, and the chat column is wider.",
      },
      {
        title: "Sign-in",
        body: "Gmail addresses can sign up through GitHub as well as Google, and failed sign-ins explain what went wrong in your language.",
      },
      {
        title: "Fixes",
        body: "Fixed the whole browser freezing when you started a new chat right after opening a settings page, answers lost when a phone went to sleep mid-reply, extra usage charged for cut-off replies, and double-spaced code blocks. Attachments are now stored on Cloudflare R2.",
      },
    ],
  },
  {
    version: "7.10",
    codename: "Silver Compass",
    date: "2026-10-17",
    summary:
      "Side-by-side model comparisons, a refreshed model lineup and picker, private attachments, and many reliability fixes.",
    highlights: [
      {
        title: "Model comparisons",
        body: "Pro and Max users can send one prompt to several models side by side, with separate settings for each and saved comparisons. Open it from the sidebar.",
      },
      {
        title: "Refreshed model lineup",
        body: "Added Claude Haiku 5.5 and Gemini 3.5 Flash Lite, and retired older generations including GPT-5.5 and earlier, Claude 4.x, older Gemini models, DeepSeek, and MiniMax. GPT-5.6 models now require Pro or Max. The Free plan includes GPT-6 Luna, Claude Haiku 5.5, and Gemini 3.8 Flash.",
      },
      {
        title: "Model picker updates",
        body: "The model picker opens beside the composer on desktop and as a sheet on mobile, shows whether each model is currently available, and remembers the last model you chose.",
      },
      {
        title: "Private attachments",
        body: "Text files you attach are now read into your prompt. Attachments are stored privately, are deleted along with their chat, and count toward a per-plan storage limit.",
      },
      {
        title: "Billing and data export",
        body: "Free trials have been replaced by limited-time offers on yearly and lifetime plans, and Pro and Max usage limits have been adjusted. Data exports are now prepared in the background and can be downloaded from Settings for seven days.",
      },
      {
        title: "Ads",
        body: "Advertisers can now target campaigns by language, and ads can appear on the homepage.",
      },
      {
        title: "Retired features",
        body: "Image and video generation, the affiliate program, and signing in to other apps with Deni AI (added in 7.9) have been removed.",
      },
      {
        title: "Fixes and polish",
        body: "Clearer translated error messages, a wider sidebar, a composer that stays at the bottom of long chats, a working Regenerate menu, and a fix for the first message from the chat home being lost. Also includes security and billing fixes.",
      },
    ],
  },
  {
    version: "7.9",
    codename: "Neon Shield",
    date: "2026-09-30",
    summary: "We made a major UI redesign, added ads, and fixed bugs.",
    highlights: [
      {
        title: "Model Addition",
        body: "Added GPT-6, Claude 5.5, and other models.",
      },
      {
        title: "UI Update",
        body: "We updated the design to feature rounded corners and redesigned the Composer.",
      },
      {
        title: "Addition of Ads",
        body: "You can now run ads at a low cost with Deni AI Ads.",
      },
      {
        title: "Integration with OAuth applications",
        body: "You can now log in to Deni AI from other apps.",
      },
      {
        title: "Minor bug fixes",
        body: "Includes bug fixes for minor issues",
      },
    ],
  },
  {
    version: "7.8.1",
    codename: "Golden Arrow",
    date: "2026-09-11",
    summary: "Faster code highlighting in chat and quicker loading of long conversations.",
    highlights: [
      {
        title: "Faster code highlighting",
        body: "Chat code blocks now highlight as they stream, without waiting on a heavy syntax engine.",
      },
      {
        title: "Faster long chats",
        body: "Opening a chat loads the latest messages first. Older messages load when you scroll up.",
      },
    ],
  },
  {
    version: "7.8.0",
    codename: "Golden Arrow",
    date: "2026-08-27",
    summary:
      "Team controls, safer chats, and a tighter security loop around how you sign in and manage memory.",
    highlights: [
      {
        title: "Chat & Memory Enhancements",
        body: "You can now have assistant messages read aloud and search through memory.",
      },
      {
        title: "Security Enhancements",
        body: "You can now view your sign-in and account action history, as well as log out of sessions even for accounts that have been logged in for several days.",
      },
      {
        title: "Project Enhancements",
        body: "You can now archive projects, configure default models, and share them with your team.",
      },
      {
        title: "Data Exporting",
        body: "You can now export your Deni AI data (e.g., chats, memory, projects, profile).",
      },
      {
        title: "Chat Importing",
        body: "You can migrate data from external sources and export data.",
      },
      {
        title: "Team Management",
        body: "Administrators and owners can now manage billing, share projects with their teams, review audit logs, and change user roles.",
      },
      {
        title: "Other changes",
        body: "PWA feature expansion, Max Mode bug fixes, and other bug fixes and UI updates.",
      },
    ],
  },
  {
    version: "7.7.0",
    codename: "Stellar Shield",
    date: "2026-08-16",
    summary:
      "The Stellar Shield release: a calmer home, featured writing, and a more durable chat shell.",
    highlights: [
      {
        title: "Featured blog",
        body: "Editorial posts can be highlighted on the public blog so product notes are easier to find.",
      },
      {
        title: "Chat reliability",
        body: "Generation recovery, usage refresh, and composer flow were tightened so long replies fail less often.",
      },
    ],
  },
  {
    version: "7.5.0",
    codename: "Crystal Tiger",
    date: "2026-06-20",
    summary: "Teams, Max Mode policy, and a clearer free-tier boost for people who verify a card.",
    highlights: [
      {
        title: "Team Max Mode policies",
        body: "Organizations can set default Max Mode limits per member instead of sharing one global cap.",
      },
      {
        title: "Card verification boost",
        body: "Free accounts can verify a card for extra capacity. Disposable email signups are blocked.",
      },
      {
        title: "Deep dark themes",
        body: "Appearance presets gained deeper dark options without changing the rest of the workspace.",
      },
    ],
  },
];
