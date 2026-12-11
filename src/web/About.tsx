import { useLang } from "./lang.js";
import { t } from "./lib/i18n.js";

function English() {
  return (
    <>
      <h1>About Guandan</h1>
      <section aria-labelledby="what">
        <h2 id="what">What is Guandan</h2>
        <p>
          Guandan (掼蛋) is a climbing card game from Jiangsu in eastern China, now played across the country. Four
          people play in two teams of two, with partners sitting opposite each other. Each team climbs through levels
          from 2 up to A, and the first team to win a hand played at A wins the match.
        </p>
        <p>
          The game uses two full decks with their jokers: 108 cards, 27 for each player. You try to get rid of all your
          cards before the others, and to help your partner do the same.
        </p>
      </section>
      <section aria-labelledby="how">
        <h2 id="how">How to play</h2>
        <p>
          On this site you play in the bottom seat. Your partner sits at the top, the next opponent on your right and
          the previous opponent on your left. Play goes round the table counterclockwise.
        </p>
        <ul>
          <li>Tap cards in your hand to select them, then press Play. Press Pass when you don't want to, or can't, play.</li>
          <li>Hint selects a legal play for you.</li>
          <li>Each turn has a clock. When a follower runs out of time, the table passes for them. A leader's time
            running out only makes the table wait.</li>
          <li>In the tribute, select one card and press Play to give it or to give a card back.</li>
        </ul>
      </section>
      <section aria-labelledby="rules">
        <h2 id="rules">The rules</h2>
        <h3>Seats, teams and levels</h3>
        <p>
          Seats 0 and 2 are one team, seats 1 and 3 the other. Both teams start at level 2. Each hand is played at one
          level: the first at 2, every later hand at the level of the team whose player finished first in the hand
          before.
        </p>
        <h3>Level cards and wild hearts</h3>
        <p>
          The cards of the hand's level are the <strong>level cards</strong>. They rank above the ace and below the
          jokers. At level 2 the order of singles is 3, 4, … K, A, 2, small joker, big joker; at level 8 an 8 beats an
          ace. The two hearts of the level rank are <strong>wild hearts</strong>: each can stand for any card except a
          joker. At level 5, the 5 of hearts with a 9 of spades is a pair of 9s, and with three 9s it is a bomb.
        </p>
        <h3>Combinations</h3>
        <ul>
          <li>Single, pair and triple: one, two or three cards of one rank. Jokers pair only with the same joker.</li>
          <li>Full house: a triple and a pair, compared by the triple.</li>
          <li>Straight: five ranks in a row, such as 3-4-5-6-7. The ace can be low (A-2-3-4-5) or high (10-J-Q-K-A), but
            nothing wraps round: J-Q-K-A-2 is not a straight. In runs the level card keeps its usual place.</li>
          <li>Three consecutive pairs, such as 3-3-4-4-5-5, and two consecutive triples, such as 7-7-7-8-8-8.</li>
          <li><strong>Bombs</strong>: four to ten cards of one rank.</li>
          <li><strong>The straight flush</strong>: a straight whose five cards share a suit.</li>
          <li><strong>The four jokers</strong>: both small and both big jokers. It beats everything.</li>
        </ul>
        <h3>Beating a play</h3>
        <p>
          You beat a play with the same combination, the same number of cards and a higher rank. Bombs beat any play
          that isn't a bomb. Among bombs the order is: a bomb of 4, a bomb of 5, a straight flush, a bomb of 6, 7, 8, 9
          and 10, then the four jokers. For example, at level 2, five 9s beat four kings, and six 4s beat a straight
          flush.
        </p>
        <h3>Playing a hand</h3>
        <p>
          The leader plays any combination; each player after that plays something higher or passes. When everyone
          else still holding cards has passed, the last player to play leads again. If that player has just played
          their last card, their partner leads. A hand ends when both players of one team have finished.
        </p>
        <h3>Moving up</h3>
        <p>
          The team of the first player to finish moves up 3 levels if the partner finished 2nd, 2 if 3rd and 1 if 4th.
          No team goes above A. To win the match, a team at A must win a hand played at A, with the partner finishing 2nd
          or 3rd.
        </p>
        <h3>Tribute and return tribute</h3>
        <p>
          From the second hand on, the losers pay <strong>tribute</strong>. If the first two finishers were not partners,
          the last player gives their highest card (not a wild heart) to the first. If they were partners, both
          players of the other team give one; the higher card goes to the first finisher. Each player who gets a card
          gives one back in <strong>return tribute</strong>: a card from 2 to 10. If the givers hold both big jokers,
          they refuse the tribute. The giver leads after a single tribute; after a double tribute, the giver of the
          higher card leads; after a refused tribute, the first finisher leads.
        </p>
      </section>
    </>
  );
}

function Chinese() {
  return (
    <>
      <h1>关于掼蛋</h1>
      <section aria-labelledby="what">
        <h2 id="what">什么是掼蛋</h2>
        <p>
          掼蛋起源于江苏，如今流行全国。四人分成两队，对家是队友。每队从2开始升级，一直打到A，先在A级打赢一局的队伍赢得比赛。
        </p>
        <p>游戏用两副带大小王的牌，共108张，每人27张。你要尽快出完手里的牌，也要帮队友出完。</p>
      </section>
      <section aria-labelledby="how">
        <h2 id="how">玩法</h2>
        <p>在本站，你坐在下方。对家在上方，下家在右边，上家在左边，出牌按逆时针方向轮转。</p>
        <ul>
          <li>点选手牌，再按“出牌”。不想出或出不了时，按“过”。</li>
          <li>“提示”会帮你选一手能出的牌。</li>
          <li>每回合都有时间限制。跟牌的人超时，系统替他过牌；领出的人超时，牌桌会一直等他出牌。</li>
          <li>进贡和还贡时，选一张牌，再按“出牌”。</li>
        </ul>
      </section>
      <section aria-labelledby="rules">
        <h2 id="rules">规则</h2>
        <h3>座位、队伍和级别</h3>
        <p>0号和2号座位是一队，1号和3号是另一队。两队都从2级开始。第一局打2，以后每局打上一局头游所在队伍的级别。</p>
        <h3>级牌和逢人配</h3>
        <p>
          本局级别的牌是<strong>级牌</strong>，比A大，比王小。打2时单张的大小是3、4……K、A、2、小王、大王；打8时，8比A大。
          两张红桃级牌叫<strong>逢人配</strong>，可以当作除大小王以外的任何牌。打5时，红桃5配黑桃9是一对9，配三张9就是炸弹。
        </p>
        <h3>牌型</h3>
        <ul>
          <li>单张、对子、三张：一张、两张或三张同点数的牌。王只能和同样的王成对。</li>
          <li>三带二：三张加一对，比三张的大小。</li>
          <li>顺子：五张连续的牌，如3-4-5-6-7。A可以在最小（A-2-3-4-5）或最大（10-J-Q-K-A），但不能转弯：J-Q-K-A-2不是顺子。级牌在顺子里按原来的位置。</li>
          <li>三连对，如3-3-4-4-5-5；钢板（两个连续的三张），如7-7-7-8-8-8。</li>
          <li><strong>炸弹</strong>：四到十张同点数的牌。</li>
          <li><strong>同花顺</strong>：五张同花色的顺子。</li>
          <li><strong>四大天王</strong>：两张小王和两张大王，最大。</li>
        </ul>
        <h3>管牌</h3>
        <p>
          要管上一手牌，须出同样牌型、同样张数、更大的牌。炸弹可以管任何非炸弹的牌。炸弹从小到大：四炸、五炸、同花顺、六炸、七炸、八炸、九炸、十炸、四大天王。
          例如打2时，五张9管四张K，六张4管同花顺。
        </p>
        <h3>一局的过程</h3>
        <p>
          领出的人可以出任何牌型，之后每人依次出更大的牌或者过。其余有牌的人都过了，最后出牌的人再领出；如果他刚好出完，由他的对家领出。一队两人都出完，这一局就结束。
        </p>
        <h3>升级</h3>
        <p>头游所在队伍升级：队友二游升3级，三游升2级，末游升1级。最高到A。打A时，A级队伍须拿头游，且队友二游或三游，才赢得比赛。</p>
        <h3>进贡和还贡</h3>
        <p>
          从第二局起要<strong>进贡</strong>。头游和二游不是一队时，末游把最大的牌（逢人配除外）给头游；是一队时，另一队两人各进贡一张，大的给头游，小的给二游。
          收到贡牌的人要<strong>还贡</strong>一张2到10的牌。进贡方有两张大王时可以抗贡。单贡后由进贡的人领出；双贡后由贡牌大的人领出；抗贡时头游领出。
        </p>
      </section>
    </>
  );
}

/** The page /about (R29). */
export function About() {
  const { lang } = useLang();
  return (
    <main className="page about">
      {lang === "zh" ? <Chinese /> : <English />}
      <p>
        <a href="/">{t(lang, "home")}</a>
      </p>
    </main>
  );
}
