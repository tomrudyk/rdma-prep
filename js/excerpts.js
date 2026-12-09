(function (root) {
  'use strict';

  // Generated from tools/quotes.json (id, paper, citation, text). tests/excerpts.test.js checks it stays in sync.
  var QUOTES = {
  "q01": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 1, p.523 (PDF p.1)",
    "text": "[...] brutal economics of cloud services business dictates that CPU usage that cannot be monetized should be minimized: a core spent on supporting high TCP throughput is a core that cannot be sold as a VM. Other applications such as distributed [...]"
  },
  "q02": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 2.1, p.524 (PDF p.2)",
    "text": "Latency: Latency is the key metric for small transfers. We now compare the average user-level latency of transferring a 2K message, using TCP and RDMA. To minimize TCP latency, the connections were pre-established and warmed, and Nagle was disabled. Latency was measured using a high resolution (≤ 1 µs) timer [48]. There was no other traffic on the network. Figure 1(c) shows that TCP latency (25.4 µs) is significantly higher than RDMA (1.7 µs for Read/Write and 2.8 µs for Send). Similar TCP latency has reported in [10] for [...]"
  },
  "q03": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 2.2, pp.524-525 (PDF pp.2-3)",
    "text": "The problem is that the PAUSE mechanism operates on a per port (and priority) basis – not on a per-flow basis. This can lead to head-of-line blocking problems; resulting in poor performance for individual flows. We now illustrate [...] Unfairness: Consider Figure 3(a). Four senders (H1-H4) send data to the single receiver (R) using RDMA WRITE operation. All senders use the same priority class. Ideally, the four senders should equally share bottleneck link (T4 to R). However, with PFC, there is unfairness. When queue starts building up on T4, it pauses incoming links (ports P2-P4). However, P2 carries just one flow (from H4), while P3 and P4 may carry multiple flows since H1, H2 and H3 must share these two ports, depending on how ECMP maps the flows. Thus, H4 receives higher throughput than H1-H3. This is known as the parking lot problem [14]."
  },
  "q04": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 2.2, p.525 (PDF p.3)",
    "text": "Victim flow: Because PAUSE frames can have a cascading effect, a flow can be hurt by congestion that is not even on its path. Consider Figure 4(a). Four senders (H11-H14), send data to R. In addition, we have a “victim flow” – VS sending to VR. Figure 4(b) shows the median throughput (250 transfers of 250MB each) of the victim flow. When there are no senders under T3, in the median case (two of H11-H14 map to T1-L1, others to T1-L2. Each of H11-H14 gets 10Gbps throughput. VS maps to one of T1’s uplinks), one might expect VS to get 20Gbps throughput. However, we see that it only gets 10Gbps. This is due to cascading PAUSEs. As T4 is the bottleneck of H11-H14 incast, it ends up PAUSEing its incoming links. This in turn leads to L3 and L4 to pause their incoming links, and so forth. Eventually, L1 and L2 end up pausing T1’s uplinks to them, and T1 is forced to PAUSE the senders. The flows on T1 that use these uplinks are equally affected by these PAUSEs, regardless of their destinations – this is also known as the head-of-the-line blocking problem."
  },
  "q05": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 3.1 (NP algorithm), p.526 (PDF p.4)",
    "text": "The algorithm follows the state machine in Figure 6 for each flow. If a marked packet arrives for a flow, and no CNP has been sent for the flow in last N microseconds, a CNP is sent immediately. Then, the NIC generates at most one CNP packet every N microseconds for the flow, if any packet that arrives within that time window was marked. We use N = 50µs in our deployment. Processing a marked [...]"
  },
  "q06": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 3.1 (RP algorithm, Eq. 1), p.526 (PDF p.4)",
    "text": "RP Algorithm: When an RP (i.e. the flow sender) gets a CNP, it reduces its current rate (RC) and updates the value of the rate reduction factor, α, like DCTCP, and remembers current rate as target rate (RT) for later recovery. The values are updated as follows: RT = RC, RC = RC(1 − α/2), α = (1 − g)α + g. (1)"
  },
  "q07": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 4, p.528 (PDF p.6)",
    "text": "The worst case scenario is that packets pending on all egress queues come from a single ingress queue. To guarantee that PFC is not triggered on this ingress queue before ECN is triggered on any of the egress queues, we need: tPFC > n ∗ tECN. Using the upper bound on the value of tPFC, we get tECN < 0.85KB. This is less than one MTU and hence infeasible. However, not only we do not have to use the upper bound on tPFC, we do not even have to use a fixed value for tPFC. Since the switch buffer is shared among all ports, tPFC should depend on how much of the shared buffer is free. Intuitively, if the buffer is largely empty, we can afford to wait longer to trigger PAUSE. The Trident II chipset in our switch allows us to configure a parameter β such that: tPFC = β(B − 8ntflight − s)/8, where s is the amount of buffer that is currently occupied. A higher β triggers PFC less often, while a lower value triggers PFC more aggressively. Note that s is equal to the sum of packets pending on all egress queues. Thus, just before ECN is triggered on any egress port, we have: s ≤ n ∗ tECN. Hence, to ensure that ECN is always triggered before PFC, we set: tECN < β(B − 8ntflight)/(8n(β + 1)). Obviously, larger β leaves more room for tECN. In our testbed, we use β = 8, which leads to tECN < 21.75KB."
  },
  "q08": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 6.2, p.532 (PDF p.10)",
    "text": "[...] show that without DCQCN, the throughput of user traffic falls rapidly, as the degree of incast goes up. This result is surprising, because even though the degree of incast goes up, the total traffic generated by incast senders stays the same (because the bottleneck is always at the receiver). The reason is the “damage” caused by PFC. As the degree of incast goes up, more PAUSE messages are generated. As these cascade through the network, they wreak havoc on user traffic. PAUSE messages that affect downlinks from spine switches can cause extensive damage, as many flows pass through these switches. For example, in a single run of the experiment with incast degree 10, the two spine switches together receive over 6 million PAUSE messages. Thus, scenarios like unfairness and victim flow (§2.2) become more likely and affect the throughput of user flows. In contrast, when DCQCN is used, the spine switches see just 3000 PAUSE messages (Figure 15). As a result, the performance of user traffic is much better. Indeed, with DCQCN, as the degree of incast goes up, there is little change in the median and tail throughput of user traffic – exactly as one would hope for."
  },
  "q09": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 1, p.524 (PDF p.2)",
    "text": "To enable efficient operation, like IB, RoCEv2 must also be deployed over a lossless L2. To this end, RoCE is deployed using Priority-based Flow Control (PFC) [18]. PFC allows an Ethernet switch to avoid buffer overflow by forcing the immediate upstream entity (either another switch or a host NIC) to pause data transmission."
  },
  "q10": {
    "paper": "Deadlock",
    "citation": "Hu et al., Deadlocks in Datacenter Networks, HotNets-XV 2016, Sec. 1 and Fig. 1, p.92 (PDF p.1)",
    "text": "Figure 1: PFC-induced deadlock: simple illustration. [Deadlock refers to] a standstill situation: there is a Cyclic Buffer Dependency (CBD) among a set of switches. Each switch in the cycle holds all the buffer needed by its upstream switch, and meanwhile is waiting for its downstream switch to release some buffer and resume its packet transmission. A simple scenario is illustrated in Figure 1."
  },
  "q11": {
    "paper": "Deadlock",
    "citation": "Hu et al., Deadlocks in Datacenter Networks, HotNets-XV 2016, Sec. 1, p.92 (PDF p.1)",
    "text": "[...] occur during updates [12]. While loops may be transient, the deadlocks caused by them are not. Deadlocks do not automatically break even after the problems (misconfiguration, failures/updates, etc.) that cause them have been fixed."
  },
  "q12": {
    "paper": "Deadlock",
    "citation": "Hu et al., Deadlocks in Datacenter Networks, HotNets-XV 2016, Sec. 2, p.93 (PDF p.2)",
    "text": "PFC may lead to deadlock, if paused links form a cycle. In a PFC-enabled network, if a subset of links simultaneously paused by PFC happen to form a directed cycle, no packets in the cycle can move even if there is no more new traffic injected into this cycle."
  },
  "q13": {
    "paper": "DCQCN",
    "citation": "Zhu et al., DCQCN, SIGCOMM 2015, Sec. 3.1 (CP and NP algorithms), p.526 (PDF p.4)",
    "text": "The CP algorithm is same as DCTCP. At an egress queue, an arriving packet is ECN-marked if the queue length exceeds a threshold. [...] The algorithm follows the state machine in Figure 6 for each flow. If a marked packet arrives for a flow, and no CNP has been sent for the flow in last N microseconds, a CNP is sent immediately."
  }
};

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Returns <figure> (cropped paper image + same text as blockquote + citation) for a quote id.
  // root: path from the current page to the site root ('' on index.html, '../' on pages/*.html).
  function html(id, root) {
    var q = Object.prototype.hasOwnProperty.call(QUOTES, id) ? QUOTES[id] : null;
    if (!q) return '';
    var prefix = root == null ? '' : String(root);
    return '<figure class="quote" id="quote-' + escapeHtml(id) + '">' +
      '<img src="' + escapeHtml(prefix + 'assets/quotes/' + id + '.png') + '" alt="' +
      escapeHtml('Page excerpt image from the ' + q.paper + ' paper (text repeated below)') + '" loading="lazy">' +
      '<blockquote class="excerpt"><p>' + escapeHtml(q.text) + '</p></blockquote>' +
      '<figcaption><cite>' + escapeHtml(q.citation) + '</cite></figcaption>' +
      '</figure>';
  }

  var api = { html: html, escape: escapeHtml, ids: Object.keys(QUOTES) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Excerpts = api;
})(typeof window !== 'undefined' ? window : this);
