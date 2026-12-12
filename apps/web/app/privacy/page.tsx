import type { Metadata } from 'next';
import { AccountPage } from '../../components/account/account-page';

export const metadata: Metadata = { title: 'Privacy notice' };

/**
 * A plain notice of what we keep and why (DPDP Act 2023, section 5). This is a learning project;
 * a public launch would need this reviewed by a lawyer.
 */
export default function PrivacyPage() {
  return (
    <AccountPage eyebrow="Last updated 11 December 2026" title="Privacy notice">
      <div className="flex flex-col gap-6 text-base text-ink [&_h2]:font-display [&_h2]:text-lg [&_p]:mt-2 [&_p]:text-ink-soft [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:text-ink-soft">
        <section>
          <h2>Who has an account</h2>
          <p>
            Only parents and guardians aged 18 or over. Children never sign up themselves. You add
            them to your account, and you decide what is kept about them.
          </p>
        </section>
        <section>
          <h2>What we keep about you</h2>
          <ul>
            <li>Your email address, to sign you in and to send you account emails.</li>
            <li>
              Your password, stored only as a one-way hash that cannot be turned back into it.
            </li>
            <li>Your first name, if you give it.</li>
            <li>
              The date you confirmed you are 18 or over, and the version of this notice you
              accepted.
            </li>
            <li>When you last signed in, and your sign-in sessions.</li>
          </ul>
          <p>We do not keep your phone number, address or the network address you sign in from.</p>
        </section>
        <section>
          <h2>What we keep about your children</h2>
          <ul>
            <li>Only if you agree, child by child: a first name or nickname you choose.</li>
            <li>
              Their year of birth or school class, school board and reading level, if you give them.
            </li>
            <li>The languages they read and what they enjoy, from fixed lists.</li>
            <li>The date you agreed, and the wording you agreed to.</li>
          </ul>
          <p>
            We use this only to choose books for their age, languages and interests. To rank
            &ldquo;Picked for&rdquo; lists, our book service reads the age, languages and interests
            only (never the name), and children with the same answers share one list. We do not
            record what a child searches, opens or clicks.
          </p>
        </section>
        <section>
          <h2>Anonymous counts</h2>
          <p>
            When anyone opens a book page or picks a search result, we add one to that book&rsquo;s
            count, and note which books are opened in the same visit. We keep only the totals: no
            account, child, address or device is attached, and the raw events are deleted within
            seconds. These totals give &ldquo;Most opened this week&rdquo; and the first books in
            &ldquo;Readers who liked this also read&rdquo;; the rest of that shelf comes from
            public, anonymous reading lists (goodbooks-10k), not from anyone here. If your browser
            sends the Global Privacy Control signal, nothing is counted.
          </p>
        </section>
        <section>
          <h2>Testing a better shelf</h2>
          <p>
            Sometimes we try two ways of ordering a shelf, such as &ldquo;Popular for age 8&rdquo;,
            to learn which one helps families find books. Each time the page loads, one of the two
            is picked at random; nothing remembers which one you saw. We count only how often each
            version was shown and how often a book on it was opened, per day, with no account,
            child, book or device attached. With Global Privacy Control you always see the usual
            shelf and nothing is counted.
          </p>
        </section>
        <section>
          <h2>Your location</h2>
          <p>
            To sort libraries and shops by distance we need a starting point: a PIN code you type,
            or your device&rsquo;s location if you allow it. A device location is rounded to about
            100 metres, the size of a street, before it leaves your browser. The point is kept on
            your device and sent to us only with each request for places near you, and with a book
            page to sort the libraries and shops that have it (it then appears in that page&rsquo;s
            address). We use it for that answer and keep no copy: it is not saved, logged, cached or
            tied to an account or child. Links to directions on OpenStreetMap carry only the
            place&rsquo;s location, not yours.
          </p>
        </section>
        <section>
          <h2>If you run a shop or library</h2>
          <p>
            When you ask to manage a place we keep your request: the place, your role there and, for
            a new place, the address, PIN code, phone number and website you give us. We check it by
            calling the place, then keep a record of who approved it and when. The place&rsquo;s
            details, books and prices are shown to everyone; your own name and email are not. Your
            requests and places are in your data download, and deleting your account removes them
            (the place itself stays listed). Stock files you upload are kept so we can show what was
            read from them; they hold books and prices, not personal details. The same goes for
            messages your shop&rsquo;s software sends us: we keep each one so you can see what it
            changed.
          </p>
        </section>
        <section>
          <h2>What we never do</h2>
          <ul>
            <li>Sell or share your data with advertisers.</li>
            <li>Show advertising aimed at children, or track children across other websites.</li>
          </ul>
        </section>
        <section>
          <h2>Your choices</h2>
          <p>
            On your account page you can download everything we keep as a file, change or delete any
            child&rsquo;s profile (which withdraws your consent for it), and delete your account
            with everything in it. Deleting is immediate and cannot be undone.
          </p>
        </section>
      </div>
    </AccountPage>
  );
}
