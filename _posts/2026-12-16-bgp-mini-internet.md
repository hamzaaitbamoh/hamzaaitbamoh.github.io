---
layout: post
title: "BGP from the Ground Up: Building a Mini Internet, Hijacking It, and Defending It"
date: 2026-12-16
categories: [networking]
tags: [bgp, routing, ibgp, route-reflector, security, lab]
background: "/img/posts/bgp.jpg"
---

BGP is the protocol that holds the internet together. Every network on the planet uses it to tell the others "these IP addresses are mine, send their traffic to me."

And here's the uncomfortable part: by default, **BGP believes whatever it's told.** If a network announces addresses that belong to someone else, its neighbours will often accept it and start sending traffic there. That's a **BGP hijack**, and it has taken down major services more than once. In 2008, a single announcement meant to block YouTube inside one country leaked to the rest of the internet and made YouTube unreachable worldwide for about two hours.

To really understand how that can happen, you need to understand how BGP spreads routes and how it picks between them. So in this post, we build a small internet from scratch, make BGP work step by step, break it on purpose, then fix it.

What's covered:

- eBGP between networks
- iBGP inside a network, `next-hop-self`, and why route reflectors exist
- BGP communities
- two hijacks: same prefix, and more-specific prefix
- whether this is a real-world threat (it is)
- defences: prefix filters, maximum-prefix, AS-path filters, and RPKI

---

## The mini internet

![Lab topology](/img/posts/bgp/topology.png)

Five "companies," each with its own Autonomous System (AS) number:

| AS | Role | Routers |
|---|---|---|
| AS100 | **VICTIM**: a company that owns 10.1.0.0/16 (think: a bank) | VICTIM |
| AS200 | **ISP-A**: the victim's internet provider | A1, ARR, A2 |
| AS300 | **ISP-B**: another provider | B1 |
| AS400 | **ATTACKER** | ATTACKER |
| AS500 | **USERS**: people trying to reach the bank | USERS |

ISP-A has three routers on purpose. It's what lets us explore iBGP and route reflectors, which are the parts of BGP people most often find confusing.

### An addressing plan you can read

Every address tells you which AS it belongs to, using the first digit of the AS number (AS100 = 1, AS200 = 2, and so on):

| What | Rule | Example |
|---|---|---|
| Router ID (Loopback0) | AS digit repeated | VICTIM = 1.1.1.1, B1 = 3.3.3.3 |
| Inside AS200 | 2.2.2.<router number> | A1 = 2.2.2.1, A2 = 2.2.2.2, ARR = 2.2.2.3 |
| Prefix a company owns | 10.<AS digit>.0.0/16 | VICTIM = 10.1.0.0/16, USERS = 10.5.0.0/16 |
| Link between two ASes | 172.16.<X><Y>.0/30 | AS300 to AS400 = 172.16.34.0/30 |
| Link inside AS200 | 10.2.<X><Y>.0/30 (router numbers) | A1 to ARR = 10.2.13.0/30 |

The lower number always gets `.1`. So `172.16.34.2` reads as "the link between AS300 and AS400, on AS400's side": the attacker. That pays off every time you read a `show` output or a traceroute.

Each company's network is simulated with a loopback (Loopback100) carrying its /16. In real life that /16 would be hundreds of servers. Here, one loopback stands in for all of them.

---

## Step 1: eBGP, talking to the neighbours

BGP doesn't discover neighbours on its own. Every session is configured by hand, and a router only originates the prefixes you explicitly tell it to. Routes it learns from neighbours are passed on automatically. Here's the VICTIM:

```
interface Loopback0
 ip address 1.1.1.1 255.255.255.255
interface Loopback100
 ip address 10.1.0.1 255.255.0.0
interface Gi0/0
 ip address 172.16.12.1 255.255.255.252
router bgp 100
 bgp router-id 1.1.1.1
 neighbor 172.16.12.2 remote-as 200
 network 10.1.0.0 mask 255.255.0.0
```

- `neighbor ... remote-as 200`: open a session with A1, which is in AS200. Different AS numbers, so this is **eBGP** (external BGP).
- `network 10.1.0.0 mask 255.255.0.0`: advertise this prefix. One classic trap: the prefix must exist in the routing table **with exactly this mask**. That's why the loopback is configured as a /16. With a /24 on the loopback, this command would advertise nothing.

The other edges follow the same pattern: A2 peers with B1, and B1 peers with A2, ATTACKER and USERS.

![BGP neighbours on B1](/img/posts/bgp/step1-bgp-summary.png)

B1 has three neighbours up, each sending one prefix. On USERS, `show ip bgp` lists only two prefixes.

How to read a BGP table:

- **10.4.0.0/16, path `300 400`**: the attacker's own prefix, learned through B1. Read the AS path from right to left: originated by AS400, passed along by AS300.
- **10.5.0.0/16, next hop `0.0.0.0`, weight `32768`**: USERS' own prefix. `0.0.0.0` means "I originated it," and 32768 is the weight Cisco gives to local routes.
- **10.1.0.0/16 is missing.** The victim's prefix never arrives.

Why? A1 learned it from the VICTIM, but nothing carries BGP routes across AS200 from A1 to A2. ISP-A's two edge routers aren't talking to each other.

---

## Step 2: iBGP, making ISP-A talk to itself

BGP between routers of the **same** AS is called **iBGP**. Two habits apply:

- Sessions are built between **loopbacks**, using `update-source Loopback0`. A loopback never goes down while the router is up, and OSPF (running inside AS200) can reach it through any available path.
- The underlying routing inside the AS is done by an **IGP**, here OSPF, which only covers AS200's own addresses: its loopbacks and internal links. The edge links (172.16.x.x) are deliberately left out.

### First attempt: A1 talks directly to A2

```
A1:  neighbor 2.2.2.2 remote-as 200
     neighbor 2.2.2.2 update-source Loopback0
A2:  neighbor 2.2.2.1 remote-as 200
     neighbor 2.2.2.1 update-source Loopback0
```

The session comes up, A2 receives 10.1.0.0/16… and doesn't use it.

#### Problem 1: an unreachable next hop

In iBGP, the **next hop is not changed**. A2 receives the route with next hop **172.16.12.1**, the VICTIM's address on the edge link. That link isn't in OSPF, so A2 has no idea how to reach it, and the route is marked unusable.

The fix is `next-hop-self`: A1 tells its iBGP peers "use **me** as the next hop."

```
A1:  neighbor 2.2.2.2 next-hop-self
A2:  neighbor 2.2.2.1 next-hop-self
```

Now A2 sees next hop 2.2.2.1, A1's loopback, which OSPF knows how to reach. B1 learns the victim's prefix, and so does USERS. But traffic still doesn't get through.

#### Problem 2: the router in the middle knows nothing

A traceroute from USERS to 10.1.0.1 reaches B1, then A2, then shows only `* * *`. Hop 3 is ARR, the router sitting between A2 and A1.

Here is the key idea. When A2 forwards a packet for 10.1.0.1, it does a **recursive lookup**:

1. 10.1.0.1 → BGP says next hop **2.2.2.1**
2. 2.2.2.1 → OSPF says "via ARR"
3. Send the packet to ARR

But the packet that reaches ARR still has **destination 10.1.0.1**. Nothing wraps it or readdresses it to A1. ARR does its own lookup for 10.1.0.1, finds nothing (it has no BGP at all), and drops it.

**The iBGP session between A1 and A2 is just a conversation between those two routers. Packets still travel hop by hop, and every router on the path must know where the destination is.**

You can see ARR's side of the story by pinging 10.1.0.1 from A2: the reply is `U.U.U`.

Each `U` is ARR actively answering "destination unreachable." The dots in between are Cisco rate-limiting those messages. So why did ARR stay completely silent (`* * *`) in the traceroute from USERS? Because to send any reply, ARR needs a route back to the sender. A2's address is directly connected to ARR, but USERS' 10.5.0.0/16 isn't known to ARR either. A silent hop in a traceroute doesn't always mean "the packet died before here." Sometimes the router just can't answer.

### Fixing it: why not just add ARR to iBGP?

The obvious fix is to give ARR a BGP session too. With a session from ARR to A1 **and** to A2, plus the A1–A2 session, every router in AS200 talks to every other one. That's called a **full mesh**, and it works.

The problem is scale. Every router needs a session to every other router:

| Routers in the AS | Full-mesh sessions |
|---|---|
| 3 | 3 |
| 10 | 45 |
| 100 | 4,950 |

And you can't just connect everyone to one central router instead, because of a fundamental iBGP rule:

> **A route learned from an iBGP neighbour is never passed on to another iBGP neighbour.**

The rule prevents loops. Within one AS, the AS number isn't added to the AS path, so BGP's usual loop detection doesn't work. If ARR only had sessions to A1 and A2, it would learn the victim's route from A1 and keep it to itself.

### The route reflector

A **route reflector** is a router allowed to break that rule for its "clients." Each edge router needs exactly one iBGP session, to the reflector, and the reflector passes routes between them.

On ARR:
```
router bgp 200
 neighbor 2.2.2.1 remote-as 200
 neighbor 2.2.2.1 update-source Loopback0
 neighbor 2.2.2.1 route-reflector-client
 neighbor 2.2.2.2 remote-as 200
 neighbor 2.2.2.2 update-source Loopback0
 neighbor 2.2.2.2 route-reflector-client
```
And on A1 and A2, a single session to ARR (2.2.2.3), with `next-hop-self`.

Don't forget `next-hop-self` here either. Without it, ARR receives routes whose next hops it can't reach, marks them unusable, and **a route reflector only reflects routes it considers best**. Nothing gets passed on.

![A2's view of the victim's route, through the reflector](/img/posts/bgp/step2b-rr-route.png)

This output is worth reading line by line:

- **`from 2.2.2.3`**: A2 received the route from ARR, the reflector.
- **`2.2.2.1 (metric 3)`**: but the **next hop is still A1**. The reflector passes routes along without making itself the next hop. Traffic flows along the physical path, and the next hop points at the router that actually connects to the victim. The metric is the OSPF cost to reach it.
- **`Originator: 2.2.2.1`**: which router first injected this route into AS200.
- **`Cluster list: 2.2.2.3`**: which reflectors it passed through.

The last two are the reflector's own loop protection: a router that sees its own ID in these fields ignores the route.

And now ARR knows every route, so the traffic gets through:

![USERS now sees the victim's prefix](/img/posts/bgp/users.png)

![Traceroute reaches the victim](/img/posts/bgp/step2b-traceroute-ok.png)

AS path `300 200 100`, and every hop is visible: B1 (172.16.**35**.1), A2 (172.16.**23**.1), ARR (10.2.**23**.2, which now answers), A1 (10.2.**13**.1), and finally the VICTIM (172.16.**12**.1).

> Side note for data center folks: this is exactly what the spine does in a [VXLAN EVPN fabric]({{ site.baseurl }}{% post_url 2026-12-10-vxlan-part1 %}). Each leaf has one iBGP session to the spines, and the spines reflect routes between leaves.

---

## Step 3: communities, labels that travel with routes

A **community** is a tag attached to a route. Routers along the way can read it and act on it: change preferences, filter, or just keep track of where a route came from. The format is `AS:number`.

The VICTIM tags its prefix with `100:1`:

```
ip bgp-community new-format
route-map TAG-OUT permit 10
 set community 100:1
router bgp 100
 neighbor 172.16.12.2 send-community
 neighbor 172.16.12.2 route-map TAG-OUT out
```

The catch: **communities are dropped unless every router forwards them.** Each hop needs `send-community` towards the next one: A1 towards ARR, ARR towards A1 and A2, A2 towards B1. Forget one, and the tag silently disappears from that point on.

![The community arrives at B1](/img/posts/bgp/b1-display-community.png)

`Community: 100:1`, two ASes away from where it was set. Also notice: **one path**, `200 100`. Keep that in mind for the next step.

> In VXLAN EVPN, route targets are a kind of community (extended communities). Forgetting `send-community extended` is one of the most common reasons an EVPN fabric "almost" works.

---

## Step 4: the hijack

Everything works. Now the ATTACKER does something simple: it announces the victim's prefix as if it were its own.

```
interface Loopback101
 ip address 10.1.0.1 255.255.0.0
router bgp 400
 network 10.1.0.0 mask 255.255.0.0
```

That's it. No exploit, no password, just two lines.

![B1's BGP table before and after the hijack](/img/posts/bgp/hijack.png)

Before: one path to 10.1.0.0/16, via `200 100`. After: two paths, and the attacker's wins.

### Why the attacker wins

When BGP has several paths to the same prefix, it compares them in a fixed order and stops at the first difference. On Cisco, the main steps are:

1. Highest weight (local to the router)
2. Highest local preference
3. Locally originated
4. **Shortest AS path**
5. Lowest origin type
6. Lowest MED
7. eBGP over iBGP
8. Lowest IGP metric to the next hop
9. Oldest route, then lowest router ID

Steps 1 to 3 are equal for both paths. At step 4, the attacker's path (`400`, one AS) is shorter than the real one (`200 100`, two ASes). Decision made. BGP has no idea which one is legitimate. It only knows which path looks better.

### What the users see

![Traceroute before and after the hijack](/img/posts/bgp/hijack2.png)

Before: five hops to the victim. After: two hops, ending at **172.16.34.2**, the attacker.

And notice what *doesn't* happen: no error, no timeout. The traceroute completes, because the attacker really has 10.1.0.1 configured and answers. From the users' point of view, "the bank" responds normally, even faster than before. Nothing looks broken. The traffic simply goes somewhere else. That's what makes hijacks so dangerous: they can intercept traffic quietly.

### Not everyone is fooled

A2, in ISP-A, also hears the attacker's announcement from B1, but with AS path `300 400`: two ASes. Its own path through A1 is just `100`: one AS. So A2 keeps the real route.

This is how real-world hijacks usually behave: **they're partial.** Networks closer to the attacker (in AS hops) believe it, networks closer to the victim don't. The damage depends on where you are on the internet.

Unless the attacker uses a trick that wins everywhere.

### Hijack 2: the more-specific prefix

First, the attacker stops the first hijack. Then it announces a **smaller piece** of the victim's range: a /24 inside the /16.

```
router bgp 400
 no network 10.1.0.0 mask 255.255.0.0
!
interface Loopback102
 ip address 10.1.1.1 255.255.255.0
router bgp 400
 network 10.1.1.0 mask 255.255.255.0
```

Now look at the victim's **own** ISP:

![A1, right next to the victim, prefers the attacker's /24](/img/posts/bgp/step4b-more-specific.png)

Even A1, the router physically connected to the victim, now sends traffic for 10.1.1.0/24 **away from the victim**, towards the attacker.

Why? Because this isn't a BGP decision at all. The /16 and the /24 are **two different prefixes**, so BGP doesn't compare them: both get installed. When a packet for 10.1.1.1 arrives, the router uses the routing table's most basic rule, **longest prefix match**: the most specific route wins, every time. A /24 beats a /16, no matter the AS path, the local preference or anything else.

![Traceroute to the hijacked /24](/img/posts/bgp/step4b-traceroute.png)

From USERS, traffic for 10.1.1.1 now stops at **172.16.34.2**, the attacker, after just two hops. Meanwhile, the rest of the /16 (like 10.1.0.1) still follows the real path to the victim, because only the /24 was stolen. That makes this attack even harder to notice: most of the victim's services keep working normally.

| | Same-prefix hijack | More-specific hijack |
|---|---|---|
| Wins by | Shorter AS path (a BGP decision) | Longest prefix match (a routing table rule) |
| Who's fooled | Networks closer to the attacker | **Everyone**, even the victim's own ISP |
| Can the victim fight back? | Partly, by having a shorter path | Only by announcing the same /24 or more specific |

---

## Is this a real-world threat?

Yes, and not a theoretical one.

Some incidents are **mistakes**: a misconfigured router leaks routes it shouldn't. Even very large networks have caused them, and they can make major services unreachable for millions of users.

Others are **deliberate**. The textbook example happened in 2018: for about two hours, an ISP announced more-specific /24s inside the address ranges of Amazon's DNS service, Route 53. DNS queries were pulled towards a fake DNS server, which sent users of the cryptocurrency site MyEtherWallet to a phishing copy of it. Roughly $150,000 in cryptocurrency was reported stolen, without Amazon or the wallet site being hacked at all. It's the exact technique from the lab above: a more-specific hijack.

And it keeps happening. In 2025, a route hijack affected the prefixes of the internet's DNS root servers. In 2026, a hosting software vendor reported that an attacker combined a BGP hijack with a valid TLS certificate to push a malicious update to some of its customers' servers.

The pattern is always the same: BGP trusts the announcement, so whoever controls the route controls the traffic.

---

## Step 5: defending

### 5a. Prefix filters: only accept what a neighbour owns

The classic defence belongs to the **provider**. ISP-B knows its customer AS400 owns 10.4.0.0/16, and nothing else. So B1 only accepts that:

```
ip prefix-list FROM-AS400 seq 10 permit 10.4.0.0/16
router bgp 300
 neighbor 172.16.34.2 prefix-list FROM-AS400 in
!
clear ip bgp 172.16.34.2 soft in
```

![B1 before and after the filter](/img/posts/bgp/step5-filtered.png)

Before the filter, B1 has the hijacked 10.1.1.0/24 from AS400. After it, only the attacker's real prefix (10.4.0.0/16) remains, and 10.1.0.0/16 comes from the legitimate path `200 100` again. The fake routes are dropped at the edge, before they ever reach the rest of the internet.

### 5b. Maximum-prefix: limit the damage of a leak

Even a trusted neighbour can make a mistake and leak thousands of routes. `maximum-prefix` sets a ceiling: if the neighbour sends more than expected, the session is shut down.

```
router bgp 300
 neighbor 172.16.34.2 maximum-prefix 10
```

### 5c. AS-path filters: only accept routes the neighbour originated

```
ip as-path access-list 1 permit ^400$
router bgp 300
 neighbor 172.16.34.2 filter-list 1 in
```

`^400$` means "the AS path is exactly 400": the route must originate in AS400 itself. Useful for customers that shouldn't be passing along anyone else's routes.

### The limit of filters, and RPKI

All of these filters work because B1 **knows** what AS400 owns. That's realistic between an ISP and its own customer, but not for the millions of prefixes an ISP receives from other providers. Nobody can maintain filters for the whole internet by hand.

That's the problem **RPKI** (Resource Public Key Infrastructure) solves. The owner of a prefix publishes a signed record, a **ROA** (Route Origin Authorization), saying "10.1.0.0/16 may only be originated by AS100, and nothing more specific than a /16." Routers that perform **Route Origin Validation (ROV)** download these records and check every announcement:

- **Valid**: the origin AS matches the ROA. Accepted.
- **Invalid**: wrong origin AS, or more specific than allowed. Dropped.
- **Not found**: no ROA exists. Usually accepted, for now.

With a ROA in place, both hijacks from this lab would be **invalid**: the wrong origin AS in the first, a prefix longer than allowed in the second.

RPKI's weakness is adoption. It only protects you if networks along the path actually drop invalid routes, and plenty still don't. A hijack can still spread through any network that isn't validating. ROAs also have to be written carefully: allowing a maximum length longer than the prefixes you actually announce makes more-specific hijacks look valid.

---

## Key takeaways

- **BGP neighbours are configured by hand**, and a prefix is only advertised if it exists in the routing table with the exact mask.
- **iBGP doesn't change the next hop**: use `next-hop-self` at the edge.
- **BGP sessions are a conversation, packets go hop by hop**: every router on the path needs the routes.
- **An iBGP route is never passed to another iBGP neighbour**: full mesh doesn't scale, so route reflectors exist.
- **Communities only survive if every hop sends them.**
- **BGP picks the best-looking path, not the legitimate one**: a shorter AS path is enough to hijack part of the internet.
- **A more-specific prefix beats everything**, because longest prefix match comes before any BGP decision.
- **Defence starts at the edge** (prefix filters, maximum-prefix, AS-path filters) and scales with **RPKI**, if enough networks validate.
