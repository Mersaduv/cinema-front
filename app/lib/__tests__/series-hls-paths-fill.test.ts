import { describe, expect, it } from "vitest";
import {
  alignSeasonHlsBasesToConfirmedEpisodes,
  applyCascadedEpisodeHls,
  applyConfirmedEpisodeHls,
  buildEmptyEpisodeHlsDiscoveryGroups,
  buildEpisodeHlsPathCandidates,
  episodeKeepsExistingPlayback,
  fillEmptyEpisodeHlsFromBases,
  listUnconfirmedEpisodeHlsCandidates,
} from "../series-hls-paths";

describe("buildEpisodeHlsPathCandidates", () => {
  it("prefers flat episode path before season-nested layout", () => {
    const candidates = buildEpisodeHlsPathCandidates({
      seriesBase: "https://cinema.af/content2/Fallout",
      seasonBase: "",
      seasonNumber: "1",
      episodeNumber: "1",
    });

    expect(candidates[0]).toBe(
      "https://cinema.af/content2/Fallout/episode-01/master.m3u8",
    );
    expect(candidates[1]).toBe(
      "https://cinema.af/content2/Fallout/season-01/episode-01/master.m3u8",
    );
  });

  it("uses explicit season base first when provided", () => {
    const candidates = buildEpisodeHlsPathCandidates({
      seriesBase: "https://cinema.af/content2/Fallout",
      seasonBase: "https://cinema.af/content2/Fallout/season-02",
      seasonNumber: "2",
      episodeNumber: "3",
    });

    expect(candidates[0]).toBe(
      "https://cinema.af/content2/Fallout/season-02/episode-03/master.m3u8",
    );
  });
});

describe("buildEmptyEpisodeHlsDiscoveryGroups", () => {
  it("groups only episodes with empty hls_url by discovery base", () => {
    const groups = buildEmptyEpisodeHlsDiscoveryGroups({
      hls_base_url: "https://cinema.af/content2/Fallout",
      seasons: [
        {
          id: "season-1",
          season_number: "1",
          hls_base_url: "",
          episodes: [
            {
              id: "episode-1",
              episode_number: "1",
              hls_url: "",
              hls_verified: false,
            },
            {
              id: "episode-2",
              episode_number: "2",
              hls_url: "http://custom.example/episode-02/master.m3u8",
              hls_verified: true,
            },
          ],
        },
      ],
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.baseUrl).toBe("https://cinema.af/content2/Fallout");
    expect(groups[0]?.episodes).toEqual([{ season: 1, episode: 1 }]);
  });
});

describe("fillEmptyEpisodeHlsFromBases", () => {
  it("fills only episodes with empty hls_url using the first layout candidate", () => {
    const form = {
      hls_base_url: "https://cinema.af/content2/Fallout",
      seasons: [
        {
          id: "season-1",
          season_number: "1",
          hls_base_url: "",
          episodes: [
            {
              id: "episode-1",
              episode_number: "1",
              hls_url: "",
              hls_verified: false,
            },
            {
              id: "episode-2",
              episode_number: "2",
              hls_url: "http://custom.example/episode-02/master.m3u8",
              hls_verified: true,
            },
          ],
        },
      ],
    };

    const { nextForm, filled } = fillEmptyEpisodeHlsFromBases(form);

    expect(filled).toHaveLength(1);
    expect(filled[0]?.hlsUrl).toBe(
      "https://cinema.af/content2/Fallout/episode-01/master.m3u8",
    );
    expect(nextForm.seasons[0]?.episodes[0]?.hls_url).toBe(
      "https://cinema.af/content2/Fallout/episode-01/master.m3u8",
    );
    expect(nextForm.seasons[0]?.episodes[1]?.hls_url).toBe(
      "http://custom.example/episode-02/master.m3u8",
    );
  });
});

describe("confirmed HLS routing", () => {
  it("probes direct-video episodes that do not already have an HLS path", () => {
    const groups = buildEmptyEpisodeHlsDiscoveryGroups(
      {
        hls_base_url: "https://cinema.af/content2/Fallout",
        seasons: [
          {
            id: "season-2",
            season_number: "2",
            hls_base_url: "",
            episodes: [
              {
                id: "episode-1",
                episode_number: "1",
                source_method: "url",
                hls_url: "",
                hls_verified: false,
              },
              {
                id: "episode-14",
                episode_number: "14",
                source_method: "hls",
                hls_url: "https://cinema.af/content2/Fallout/season-02/episode-14/master.m3u8",
                hls_verified: true,
              },
            ],
          },
        ],
      },
      { includeOtherMethods: true },
    );

    expect(groups[0]?.episodes).toEqual([{ season: 2, episode: 1 }]);
  });

  it("assigns only confirmed packages and drops season roots without an HLS episode", () => {
    const applied = applyConfirmedEpisodeHls(
      {
        hls_base_url: "https://cinema.af/content2/Fallout",
        seasons: [
          {
            id: "season-1",
            season_number: "1",
            hls_base_url: "https://cinema.af/content2/Fallout/season-01",
            episodes: [
              {
                id: "episode-1",
                episode_number: "1",
                source_method: "url",
                video_url: "http://cdn.example/s01e01.mp4",
                hls_url: "",
                hls_verified: false,
              },
            ],
          },
          {
            id: "season-2",
            season_number: "2",
            hls_base_url: "",
            episodes: [
              {
                id: "episode-14",
                episode_number: "14",
                source_method: "url",
                video_url: "http://cdn.example/s02e14.mp4",
                hls_url: "",
                hls_verified: false,
              },
            ],
          },
        ],
      },
      [
        {
          seasonId: "season-2",
          episodeId: "episode-14",
          hlsUrl: "https://cinema.af/content2/Fallout/season-02/episode-14/master.m3u8",
        },
      ],
    );

    expect(applied.nextForm.seasons[0]?.episodes[0]?.source_method).toBe("url");
    expect(applied.nextForm.seasons[0]?.episodes[0]?.hls_url).toBe("");
    expect(applied.nextForm.seasons[1]?.episodes[0]?.source_method).toBe("hls");
    expect(applied.filled).toHaveLength(1);

    const aligned = alignSeasonHlsBasesToConfirmedEpisodes(
      applied.nextForm.seasons,
      "https://cinema.af/content2/Fallout",
    );

    expect(aligned[0]?.hls_base_url).toBe("");
    expect(aligned[1]?.hls_base_url).toBe("https://cinema.af/content2/Fallout/season-02");
  });

  it("lists a processing candidate without writing an HLS link onto an empty episode", () => {
    const form = {
      hls_base_url: "https://cinema.af/content2/Fallout",
      seasons: [
        {
          id: "season-1",
          season_number: "1",
          hls_base_url: "",
          episodes: [
            {
              id: "episode-1",
              episode_number: "1",
              source_method: "url",
              hls_url: "",
              hls_verified: false,
            },
          ],
        },
      ],
    };

    const candidates = listUnconfirmedEpisodeHlsCandidates(form);

    expect(form.seasons[0]?.episodes[0]?.hls_url).toBe("");
    expect(candidates).toEqual([
      {
        seasonId: "season-1",
        episodeId: "episode-1",
        hlsUrl: "https://cinema.af/content2/Fallout/season-01/episode-01/master.m3u8",
      },
    ]);
  });

  it("does not send an episode that already has a direct video to HLS processing", () => {
    const candidates = listUnconfirmedEpisodeHlsCandidates({
      hls_base_url: "https://cinema.af/content2/Fallout",
      seasons: [
        {
          id: "season-1",
          season_number: "1",
          hls_base_url: "",
          episodes: [
            {
              id: "episode-mp4",
              episode_number: "2",
              source_method: "url",
              video_url: "http://cdn.example/ep.mp4",
              hls_url: "",
              hls_verified: false,
            },
          ],
        },
      ],
    });

    expect(candidates).toEqual([]);
  });
});

describe("applyCascadedEpisodeHls", () => {
  const cascadeInput = {
    previousSeriesBase: "",
    nextSeriesBase: "https://cinema.af/content2/Fallout",
    previousSeasonContext: "",
    seasonBase: "https://cinema.af/content2/Fallout/season-02",
    seasonNumber: "2",
    explicitEpisodeMaster: null,
    explicitEpisodeNumber: null,
  };

  it("keeps episodes that already have a direct video", () => {
    const episode = {
      episode_number: "1",
      source_method: "url" as const,
      video_url: "http://cdn.example/s01e01.mp4",
      embed_url: "",
      hls_url: "",
      hls_verified: false,
    };

    expect(episodeKeepsExistingPlayback(episode)).toBe(true);
    expect(applyCascadedEpisodeHls(episode, cascadeInput)).toEqual(episode);
  });

  it("turns empty direct-video rows into HLS paths from the new root", () => {
    const next = applyCascadedEpisodeHls(
      {
        episode_number: "3",
        source_method: "url" as const,
        video_url: "",
        embed_url: "",
        hls_url: "",
        hls_verified: false,
      },
      cascadeInput,
    );

    expect(next.source_method).toBe("hls");
    expect(next.hls_url).toBe(
      "https://cinema.af/content2/Fallout/season-02/episode-03/master.m3u8",
    );
    expect(next.video_url).toBe("");
  });

  it("does not replace a manual HLS path", () => {
    const next = applyCascadedEpisodeHls(
      {
        episode_number: "3",
        source_method: "hls" as const,
        video_url: "",
        embed_url: "",
        hls_url: "http://custom.example/episode-03/master.m3u8",
        hls_verified: true,
      },
      cascadeInput,
    );

    expect(next.hls_url).toBe("http://custom.example/episode-03/master.m3u8");
    expect(next.hls_verified).toBe(true);
  });
});
