package com.cirrus.weather;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** 2.2.6: builds "City, AB" labels with an abbreviated province or state. */
final class PlaceNames {
    private static final Map<String, String> ABBR = new HashMap<>();

    private static void add(String abbr, String name) {
        ABBR.put(key(name), abbr);
    }

    private static String key(String s) {
        String n = Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.toLowerCase(Locale.ROOT).trim();
    }

    static {
        String[] ca = {"AB=Alberta", "BC=British Columbia", "MB=Manitoba", "NB=New Brunswick",
            "NL=Newfoundland and Labrador", "NS=Nova Scotia", "ON=Ontario", "PE=Prince Edward Island",
            "QC=Quebec", "SK=Saskatchewan", "NT=Northwest Territories", "NU=Nunavut", "YT=Yukon"};
        String[] us = {"AL=Alabama", "AK=Alaska", "AZ=Arizona", "AR=Arkansas", "CA=California", "CO=Colorado",
            "CT=Connecticut", "DE=Delaware", "DC=District of Columbia", "FL=Florida", "GA=Georgia", "HI=Hawaii",
            "ID=Idaho", "IL=Illinois", "IN=Indiana", "IA=Iowa", "KS=Kansas", "KY=Kentucky", "LA=Louisiana",
            "ME=Maine", "MD=Maryland", "MA=Massachusetts", "MI=Michigan", "MN=Minnesota", "MS=Mississippi",
            "MO=Missouri", "MT=Montana", "NE=Nebraska", "NV=Nevada", "NH=New Hampshire", "NJ=New Jersey",
            "NM=New Mexico", "NY=New York", "NC=North Carolina", "ND=North Dakota", "OH=Ohio", "OK=Oklahoma",
            "OR=Oregon", "PA=Pennsylvania", "RI=Rhode Island", "SC=South Carolina", "SD=South Dakota",
            "TN=Tennessee", "TX=Texas", "UT=Utah", "VT=Vermont", "VA=Virginia", "WA=Washington",
            "WV=West Virginia", "WI=Wisconsin", "WY=Wyoming"};
        for (String s : ca) add(s.substring(0, 2), s.substring(3));
        for (String s : us) add(s.substring(0, 2), s.substring(3));
        add("NL", "Newfoundland");
    }

    /** "Calgary, AB"; other countries get the country code; with neither, just the city. */
    static String label(String city, String admin1, String countryCode) {
        if (city == null) city = "";
        String a = admin1 == null ? "" : admin1.trim();
        String cc = countryCode == null ? "" : countryCode.trim().toUpperCase(Locale.ROOT);
        String abbr = a.isEmpty() ? null : ABBR.get(key(a));
        if (abbr == null && a.length() == 2 && a.equals(a.toUpperCase(Locale.ROOT))) abbr = a;
        if (abbr != null && (cc.isEmpty() || cc.equals("CA") || cc.equals("US"))) return city + ", " + abbr;
        if (!cc.isEmpty()) return city + ", " + cc;
        return city;
    }

    private PlaceNames() {}
}
